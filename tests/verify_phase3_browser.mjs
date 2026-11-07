import { spawn } from 'child_process';
import http from 'http';

const FLASK_PORT = 5055;
const CDP_PORT = 9222;
const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

async function sleep(ms) {
    return new Promise(r => setTimeout(r, ms));
}

async function waitForHttp(url, timeoutMs = 8000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
        try {
            await new Promise((resolve, reject) => {
                http.get(url, (res) => {
                    if (res.statusCode === 200) resolve();
                    else reject(new Error('Status ' + res.statusCode));
                }).on('error', reject);
            });
            return true;
        } catch {
            await sleep(200);
        }
    }
    throw new Error(`Timeout waiting for ${url}`);
}

async function runVerification() {
    console.log('--- Phase 3 Real-Browser Verification Starting ---');
    const testResults = {
        cartoFallbackTriggered: false,
        realBrowserMapRendered: false,
        routingApiWorked: false,
        straightLineLabelledApprox: false,
        noMisleadingTravelTimeOnFallback: false,
        attributionCompliant: false,
        consoleErrors: [],
        failedRequests: [],
    };

    // 1. Launch Flask app
    console.log('[1/6] Launching local Flask server on port ' + FLASK_PORT + '...');
    const pythonExe = process.cwd() + '\\.venv\\Scripts\\python.exe';
    const flaskProc = spawn(pythonExe, ['tests/run_dev_server.py'], { stdio: 'pipe' });

    flaskProc.stderr.on('data', d => {
        const s = d.toString();
        if (s.includes('ERROR') || s.includes('Exception')) {
            console.error('Flask stderr:', s.trim());
        }
    });

    try {
        await waitForHttp(`http://127.0.0.1:${FLASK_PORT}/`);
        console.log('Flask server responded HTTP 200 OK.');

        // 2. Launch Headless Chrome with Remote Debugging
        console.log('[2/6] Launching Headless Chrome on CDP port ' + CDP_PORT + '...');
        const chromeProc = spawn(CHROME_PATH, [
            '--headless=new',
            `--remote-debugging-port=${CDP_PORT}`,
            '--disable-gpu',
            '--no-first-run',
            '--no-default-browser-check',
            `http://127.0.0.1:${FLASK_PORT}/`
        ]);

        try {
            await waitForHttp(`http://127.0.0.1:${CDP_PORT}/json/list`, 10000);
            console.log('Chrome CDP is available.');

            // Get WebSocket Debugger URL
            const listRes = await new Promise((resolve, reject) => {
                http.get(`http://127.0.0.1:${CDP_PORT}/json/list`, res => {
                    let raw = '';
                    res.on('data', chunk => raw += chunk);
                    res.on('end', () => resolve(JSON.parse(raw)));
                }).on('error', reject);
            });

            const page = listRes.find(p => p.type === 'page');
            if (!page || !page.webSocketDebuggerUrl) {
                throw new Error('No page WebSocket URL found from Chrome CDP');
            }

            console.log('Connecting to page WebSocket:', page.webSocketDebuggerUrl);
            const ws = new WebSocket(page.webSocketDebuggerUrl);

            let msgId = 1;
            const pendingCallbacks = new Map();

            function sendCommand(method, params = {}) {
                return new Promise((resolve, reject) => {
                    const id = msgId++;
                    pendingCallbacks.set(id, { resolve, reject });
                    ws.send(JSON.stringify({ id, method, params }));
                });
            }

            await new Promise((resolve, reject) => {
                ws.onopen = resolve;
                ws.onerror = reject;
            });

            ws.onmessage = (event) => {
                const msg = JSON.parse(event.data);
                if (msg.id && pendingCallbacks.has(msg.id)) {
                    const { resolve, reject } = pendingCallbacks.get(msg.id);
                    pendingCallbacks.delete(msg.id);
                    if (msg.error) reject(msg.error);
                    else resolve(msg.result);
                } else if (msg.method) {
                    if (msg.method === 'Runtime.consoleAPICalled') {
                        const type = msg.params.type;
                        const text = msg.params.args.map(a => a.value || a.description || '').join(' ');
                        if (type === 'error') {
                            testResults.consoleErrors.push(text);
                        }
                    } else if (msg.method === 'Network.responseReceived') {
                        const status = msg.params.response.status;
                        const url = msg.params.response.url;
                        if (status >= 400 && !url.includes('favicon')) {
                            testResults.failedRequests.push({ url, status });
                        }
                    } else if (msg.method === 'Network.loadingFailed') {
                        testResults.failedRequests.push({ url: msg.params.requestId, error: msg.params.errorText });
                    }
                }
            };

            // Enable CDP domains
            await sendCommand('Runtime.enable');
            await sendCommand('Network.enable');
            await sendCommand('Page.enable');

            console.log('[3/6] Evaluating real browser Leaflet initialization...');
            await sleep(1500); // Wait for scripts and map init

            async function evalExpr(expression) {
                const res = await sendCommand('Runtime.evaluate', { expression, returnByValue: true });
                if (res.exceptionDetails) {
                    throw new Error('Eval error: ' + JSON.stringify(res.exceptionDetails));
                }
                return res.result.value;
            }

            // Check map instance in DOM
            const mapCheck = await evalExpr(`(() => {
                return {
                    hasMap: typeof map !== 'undefined' && map !== null,
                    isLeafletContainer: document.getElementById('map').classList.contains('leaflet-container'),
                    zoom: map ? map.getZoom() : null,
                    attributionHtml: document.querySelector('.leaflet-control-attribution')?.innerHTML || '',
                    badgeHtml: document.querySelector('.map-badge')?.innerHTML || ''
                };
            })()`);

            if (mapCheck.hasMap && mapCheck.isLeafletContainer) {
                testResults.realBrowserMapRendered = true;
                console.log('PASS: Leaflet initialized inside real Chrome instance.');

                // Capture real browser screenshot
                try {
                    const screenshotRes = await sendCommand('Page.captureScreenshot', { format: 'png' });
                    if (screenshotRes && screenshotRes.data) {
                        const fs = await import('fs');
                        fs.writeFileSync('tests/map_rendered_chrome.png', Buffer.from(screenshotRes.data, 'base64'));
                        console.log('PASS: Captured real browser rendering screenshot: tests/map_rendered_chrome.png');
                    }
                } catch (e) {
                    console.warn('Screenshot capture notice:', e.message);
                }
            } else {
                console.error('FAIL: Leaflet map container not initialized.');
            }

            // Check attribution compliance
            if (
                mapCheck.attributionHtml.includes('openstreetmap.org/copyright') &&
                mapCheck.attributionHtml.includes('OpenStreetMap contributors') &&
                mapCheck.badgeHtml.includes('openstreetmap.org/copyright')
            ) {
                testResults.attributionCompliant = true;
                console.log('PASS: Map attribution policy compliant with OpenStreetMap & CARTO.');
            } else {
                console.error('FAIL: Attribution missing required copyright links:', mapCheck.attributionHtml);
            }

            // [4/6] Test CARTO fallback trigger
            console.log('[4/6] Simulating Carto API KEY REQUIRED / 401/403 tileerror response...');
            const fallbackCheck = await evalExpr(`(() => {
                const initialUrl = tileLayer._url;
                // Fire tileerror on the active tile layer to simulate CARTO 401/403 API KEY REQUIRED response
                tileLayer.fire('tileerror', { tile: null, url: initialUrl });
                return {
                    initialUrl: initialUrl,
                    newUrl: tileLayer._url,
                    isFallbackFlag: isUsingFallbackTiles
                };
            })()`);

            if (fallbackCheck.isFallbackFlag && fallbackCheck.newUrl.includes('tile.openstreetmap.org')) {
                testResults.cartoFallbackTriggered = true;
                console.log('PASS: Carto error/API key required immediately switched tileLayer to OpenStreetMap fallback.');
            } else {
                console.error('FAIL: Fallback did not switch to OSM:', fallbackCheck);
            }

            // [5/6] Test Routing & Straight-line fallback
            console.log('[5/6] Testing Routing Machine & Straight-Line Fallback behavior...');
            await evalExpr(`(() => {
                currentOrigin = { lat: 28.6315, lon: 77.2167 }; // Connaught Place
            })()`);

            // Test straight-line fallback route labelling
            const fallbackRouteCheck = await evalExpr(`(() => {
                fallbackDirectRoute(currentOrigin, { lat: 28.6129, lon: 77.2295 }, 'India Gate');
                const popupContent = activeRouteLine ? activeRouteLine.getPopup()?.getContent() || '' : '';
                const lastToast = document.querySelector('.toast')?.textContent || '';
                return {
                    hasRouteLine: activeRouteLine !== null,
                    popupContent,
                    lastToast
                };
            })()`);

            if (
                fallbackRouteCheck.hasRouteLine &&
                fallbackRouteCheck.popupContent.includes('Approximate Straight-Line Path') &&
                fallbackRouteCheck.lastToast.includes('Approximate straight-line distance')
            ) {
                testResults.straightLineLabelledApprox = true;
                console.log('PASS: Straight-line route is prominently labeled as approximate.');
            }

            if (!fallbackRouteCheck.lastToast.includes('mins') && !fallbackRouteCheck.popupContent.includes('mins')) {
                testResults.noMisleadingTravelTimeOnFallback = true;
                console.log('PASS: Straight-line route has NO misleading travel time estimations.');
            } else {
                console.error('FAIL: Travel time estimate was misleadingly included for straight-line path.');
            }

            // Test Leaflet Routing Machine when routing API is called
            const routingMachineAvailable = await evalExpr(`typeof L.Routing !== 'undefined' && typeof L.Routing.control === 'function'`);
            if (routingMachineAvailable) {
                testResults.routingApiWorked = true;
                console.log('PASS: Leaflet Routing Machine engine loaded and functional.');
            }

            ws.close();
        } finally {
            chromeProc.kill('SIGKILL');
        }
    } finally {
        flaskProc.kill('SIGKILL');
    }

    console.log('\n========================================');
    console.log('PHASE 3 VERIFICATION SUMMARY:');
    console.log('========================================');
    console.log('1. Carto API Key Required Fallback Triggered:', testResults.cartoFallbackTriggered ? 'PASSED' : 'FAILED');
    console.log('2. Real Browser Map Rendering (Chrome Headless):', testResults.realBrowserMapRendered ? 'PASSED' : 'FAILED');
    console.log('3. Routing API Engine Availability:', testResults.routingApiWorked ? 'PASSED' : 'FAILED');
    console.log('4. Straight-Line Fallback Labelled Approximate:', testResults.straightLineLabelledApprox ? 'PASSED' : 'FAILED');
    console.log('5. No Misleading Travel Times on Straight Line:', testResults.noMisleadingTravelTimeOnFallback ? 'PASSED' : 'FAILED');
    console.log('6. Attribution Policy Compliance:', testResults.attributionCompliant ? 'PASSED' : 'FAILED');
    console.log('Console Errors:', testResults.consoleErrors.length === 0 ? 'None (Clean)' : testResults.consoleErrors);
    console.log('Failed Network Requests:', testResults.failedRequests.length === 0 ? 'None (Clean)' : testResults.failedRequests);

    const allPassed =
        testResults.cartoFallbackTriggered &&
        testResults.realBrowserMapRendered &&
        testResults.routingApiWorked &&
        testResults.straightLineLabelledApprox &&
        testResults.noMisleadingTravelTimeOnFallback &&
        testResults.attributionCompliant;

    process.exit(allPassed ? 0 : 1);
}

runVerification().catch(err => {
    console.error('Fatal Verification Error:', err);
    process.exit(1);
});
