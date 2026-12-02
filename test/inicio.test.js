const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../client/inicio/src/js/inicio.js'), 'utf8');
const databaseKey = 'talentday-qr-reader';
const qrPrefix = 'https://check-in.example/confirmar-asistencia/';
const ordinaryId = 'aB7_'.repeat(10);
const signingId = 'cD8-'.repeat(10);
const qrStatuses = {
    [qrPrefix + ordinaryId]: 'ok',
    [qrPrefix + signingId]: 'sign',
    [qrPrefix + '1']: 'ok',
    [qrPrefix + '2']: 'ok',
    [qrPrefix + '13']: 'sign'
};
const settle = () => new Promise(resolve => setImmediate(resolve));
const deferred = () => {
    let resolve, reject;
    const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
    return { promise, resolve, reject };
};

function createApp(options = {}) {
    const elements = new Map();
    const handlers = new Map();
    const timers = new Map();
    const intervals = [];
    const calls = [];
    const errors = [];
    const redirects = [];
    const storage = new Map([[databaseKey, options.rawStorage ?? JSON.stringify(options.records ?? [])]]);
    let now = Date.parse('2026-11-24T12:00:00Z');
    let timerId = 0;
    let scanner;
    let reloads = 0;
    let failWrites = false;
    let responder = options.respond || (() => []);
    const element = id => {
        if (!elements.has(id)) {
            const classes = new Set();
            elements.set(id, {
                id, style: {}, dataset: {}, textContent: '', disabled: false,
                classList: { add: name => classes.add(name), remove: name => classes.delete(name), contains: name => classes.has(name) },
                addEventListener: (type, fn) => handlers.set(`${id}:${type}`, fn)
            });
        }
        return elements.get(id);
    };
    const document = { cookie: 'talentday-qr-reader=test-device', body: element('body'), getElementById: element };
    const developerMenu = element('developer-menu');
    developerMenu.open = false;
    developerMenu.showModal = () => { developerMenu.open = true; };
    developerMenu.close = () => { developerMenu.open = false; };
    element('participant-qrs').textContent = JSON.stringify(qrStatuses);
    const location = { assign: url => redirects.push(url), reload: () => reloads++ };
    const window = {
        innerWidth: options.landscape ? 844 : 390,
        innerHeight: options.landscape ? 390 : 844,
        location,
        confirm: options.confirm || (() => true),
        addEventListener: (type, fn) => handlers.set(`window:${type}`, fn)
    };
    const navigator = { onLine: options.online ?? false, userAgent: 'test-browser' };
    const $ = target => target === document ? {
        ready: fn => fn(),
        on: (type, selector, fn) => handlers.set(`${selector.slice(1)}:${type}`, fn)
    } : {
        removeClass(name) { target.classList.remove(name); return this; },
        addClass(name) { target.classList.add(name); return this; }
    };
    $.ajax = request => {
        calls.push(request);
        return Promise.resolve().then(() => responder(request));
    };
    class Scanner {
        constructor(video, decode, config) { this.decode = decode; this.config = config; this.starts = 0; this.stops = 0; scanner = this; }
        start() { this.starts++; return options.start ? options.start(this.starts) : Promise.resolve(); }
        stop() { this.stops++; }
    }
    class ClockDate extends Date {
        constructor(...args) { super(...(args.length ? args : [now])); }
        static now() { return now; }
    }
    vm.runInNewContext(source, {
        $, document, window, navigator, location, QrScanner: Scanner, Date: ClockDate, URL,
        Audio: class { play() { return Promise.reject(new Error('Audio blocked')); } },
        alert() {}, console: { log() {}, error: (...args) => errors.push(args) },
        localStorage: {
            getItem: key => storage.get(key) ?? null,
            removeItem: key => storage.delete(key),
            setItem(key, value) { if (failWrites) throw Error('Storage is full'); storage.set(key, String(value)); }
        },
        setTimeout: (fn, ms) => { const id = ++timerId; timers.set(id, { fn, ms }); return id; },
        clearTimeout: id => timers.delete(id),
        setInterval: fn => intervals.push(fn)
    }, { filename: 'inicio.js' });
    return {
        element, scanner, calls, errors, redirects, storage, navigator, intervals,
        records: () => JSON.parse(storage.get(databaseKey) ?? '[]'),
        status: () => element('status').textContent,
        scan: id => { now += 1; scanner.decode({ data: qrPrefix + id }); },
        decode: value => scanner.decode(value),
        click: id => handlers.get(`${id}:click`).call(element(id)),
        fireTimers(ms) { now += ms; for (const [id, timer] of [...timers]) if (timer.ms === ms) { timers.delete(id); timer.fn(); } },
        hasTimer: ms => [...timers.values()].some(timer => timer.ms === ms),
        async online() { navigator.onLine = true; handlers.get('window:online')(); await settle(); },
        resize(width, height) { window.innerWidth = width; window.innerHeight = height; handlers.get('window:resize')(); },
        respond: fn => { responder = fn; },
        failWrites: () => { failWrites = true; },
        reloads: () => reloads
    };
}

const record = (id, action, hash, timestamp) => ({ id, inOrOut: action, uniqueHash: hash, timestamp, idDevice: 'test-device' });
const tapVersion = (app, times = 4) => { for (let tap = 0; tap < times; tap++) app.click('scanner-version'); };

test('four taps within the time window open a developer menu that can be closed', async () => {
    const local = record(ordinaryId, 'in', 'test-scan', '2026-11-24T11:00:00Z');
    const app = createApp({ records: [local] });
    await settle();
    tapVersion(app, 3);
    assert.equal(app.element('developer-menu').open, false);
    app.fireTimers(1500);
    tapVersion(app, 3);
    assert.equal(app.element('developer-menu').open, false);
    tapVersion(app, 1);
    assert.equal(app.element('developer-menu').open, true);
    app.click('close-developer-menu');
    assert.equal(app.element('developer-menu').open, false);
    assert.deepEqual(app.records(), [local]);
});

test('a confirmed local reset clears only scan history and allows a fresh entry', async () => {
    const local = record(ordinaryId, 'in', 'test-scan', '2026-11-24T11:00:00Z');
    let confirmed = false;
    const app = createApp({ records: [local], confirm: () => confirmed });
    await settle();
    app.storage.set('unrelated', 'keep');
    app.scan(ordinaryId);
    assert.match(app.status(), /ya ha entrado/);
    tapVersion(app);
    app.click('delete-local-scans');
    assert.deepEqual(app.records(), [local]);
    confirmed = true;
    app.click('delete-local-scans');
    assert.equal(app.storage.has(databaseKey), false);
    assert.equal(app.storage.get('unrelated'), 'keep');
    assert.match(app.element('developer-menu-status').textContent, /Lecturas locales eliminadas/);
    assert.equal(app.calls.length, 0);
    app.click('close-developer-menu');
    app.scan(ordinaryId);
    assert.match(app.status(), /Bienvenid/);
    assert.equal(app.records().length, 1);
});

test('the open developer menu pauses scans and sync, and a pending response cannot undo a local reset', async () => {
    const local = record(ordinaryId, 'in', 'test-scan', '2026-11-24T11:00:00Z');
    const upload = deferred();
    const app = createApp({ online: true, records: [local], respond: () => upload.promise });
    await settle();
    assert.equal(app.calls.length, 1);
    tapVersion(app);
    app.click('delete-local-scans');
    upload.resolve([local]);
    await settle();
    app.scan(ordinaryId);
    await app.online();
    assert.equal(app.calls.length, 1);
    assert.equal(app.storage.has(databaseKey), false);
    app.click('close-developer-menu');
    app.respond(() => []);
    await app.online();
    assert.deepEqual(JSON.parse(app.calls[1].data), []);
});

test('camera startup completes without waiting for the network', async () => {
    const upload = deferred();
    const app = createApp({ online: true, respond: () => upload.promise });
    await settle();
    assert.equal(app.scanner.starts, 1);
    assert.match(app.status(), /Apunta la cámara/);
    assert.equal(app.scanner.config.returnDetailedScanResult, true);
    upload.resolve([]);
    await settle();
});

test('denied camera access offers a working retry', async () => {
    const app = createApp({ start: attempt => attempt === 1 ? Promise.reject(Error('Permission denied')) : Promise.resolve() });
    await settle();
    assert.match(app.status(), /permisos/);
    assert.equal(app.element('unblock-button').textContent, 'Reintentar');
    app.click('unblock-button');
    await settle();
    assert.equal(app.scanner.starts, 2);
    assert.match(app.status(), /Apunta la cámara/);
});

test('a pending camera permission request cannot trigger sleep', async () => {
    const permission = deferred();
    const app = createApp({ start: () => permission.promise });
    assert.equal(app.hasTimer(60000), false);
    permission.resolve();
    await settle();
    assert.equal(app.hasTimer(60000), true);
});

test('ordinary attendees enter without being mistaken for signing-list members', async () => {
    const app = createApp(); await settle(); app.scan(ordinaryId);
    assert.match(app.status(), /Bienvenid/);
    assert.equal(app.records().length, 1);
    assert.equal(app.records()[0].id, ordinaryId);
    assert.equal(app.records()[0].inOrOut, 'in');
    assert.equal(app.records()[0].idDevice, 'test-device');
    assert.equal(Number.isFinite(Date.parse(app.records()[0].timestamp)), true);
});

for (const [kind, id] of [['numeric ID', '13'], ['token ID', signingId]]) {
    test(`an attendee with a ${kind} is saved only after signing confirmation`, async () => {
        const app = createApp(); await settle(); app.scan(id);
        assert.match(app.status(), /debe firmar/);
        assert.equal(app.element('scan-area').style.backgroundColor, 'rgba(234,202,43,0.5)');
        assert.equal(app.records().length, 0);
        app.click('extra-button');
        assert.equal(app.records().length, 1);
        assert.equal(app.records()[0].id, id);
        app.click('extra-button');
        assert.equal(app.records().length, 1);
        app.click('toggle-mode-button'); app.fireTimers(5000); app.scan(id);
        assert.match(app.status(), /Puede salir/);
        app.click('toggle-mode-button'); app.fireTimers(5000); app.scan(id);
        assert.match(app.status(), /había salido/);
        assert.deepEqual(app.records().map(row => row.inOrOut), ['in', 'out', 'in']);
    });
}

test('entry, repeated entry, exit and repeated exit preserve the correct state', async () => {
    const app = createApp(); await settle(); app.scan(ordinaryId);
    app.click('unblock-button'); app.fireTimers(5000); app.scan(ordinaryId);
    assert.match(app.status(), /ya ha entrado/); assert.equal(app.records().length, 1);
    app.click('toggle-mode-button'); app.fireTimers(5000); app.scan(ordinaryId);
    assert.match(app.status(), /Puede salir/); assert.equal(app.records().at(-1).inOrOut, 'out');
    app.click('unblock-button'); app.fireTimers(5000); app.scan(ordinaryId);
    assert.match(app.status(), /Leer de entrada/); assert.equal(app.records().length, 2);
});

test('exit without an entry and a stale signing confirmation cannot create records', async () => {
    const app = createApp(); await settle(); app.scan('13');
    app.click('toggle-mode-button'); app.click('extra-button'); app.fireTimers(5000); app.scan('13');
    assert.match(app.status(), /No consta/); assert.equal(app.records().length, 0);
});

test('latest timestamps win even when records are unsorted or IDs are numeric', async () => {
    const app = createApp({ records: [record(1, 'out', 'new', '2026-11-24T11:00:00Z'), record(1, 'in', 'old', '2026-11-24T10:00:00Z')] });
    await settle(); app.scan('1');
    assert.match(app.status(), /había salido/);
    assert.equal(app.records().at(-1).inOrOut, 'in');
});

test('QR validation requires an exact URL in the participant roster', async () => {
    const app = createApp(); await settle();
    for (const content of [qrPrefix + '850', qrPrefix + 'x'.repeat(40), qrPrefix + ordinaryId + '/', qrPrefix + ordinaryId + '?test=1', 'https://example.com/confirmar-asistencia/' + ordinaryId, 'constructor']) {
        app.decode({ data: content }); assert.match(app.status(), /inválido/); app.click('unblock-button');
    }
    assert.equal(app.records().length, 0);
    app.scan(ordinaryId); assert.match(app.status(), /Bienvenid/); assert.equal(app.records().length, 1);
});

test('sleep stops the camera and wake restarts it', async () => {
    const app = createApp(); await settle(); app.fireTimers(60000);
    assert.equal(app.scanner.stops, 1);
    assert.equal(app.element('unblock-button').textContent, 'Escanear');
    app.click('unblock-button'); await settle();
    assert.equal(app.scanner.starts, 2); assert.match(app.status(), /Apunta la cámara/);
});

test('landscape starts with orientation guidance and starts the camera after rotation', async () => {
    const app = createApp({ landscape: true }); await settle();
    assert.equal(app.scanner.starts, 0); assert.match(app.status(), /rotación/);
    app.resize(390, 844); await settle();
    assert.equal(app.scanner.starts, 1); assert.match(app.status(), /Apunta la cámara/);
});

test('an upload response preserves scans added while the request was pending', async () => {
    const old = record('1', 'in', 'old', '2026-11-24T10:00:00Z');
    const upload = deferred();
    const app = createApp({ records: [old], respond: req => req.url.endsWith('/record/') ? Promise.reject({ status: 0 }) : upload.promise });
    await settle(); await app.online();
    app.scan('2'); await settle();
    upload.resolve([old]); await settle();
    assert.deepEqual(app.records().map(row => row.id), ['1', '2']);
    assert.equal(app.records()[1].idDevice, 'test-device');
});

test('bulk synchronization excludes a direct upload that has not completed', async () => {
    const direct = deferred();
    const app = createApp({ respond: req => req.url.endsWith('/record/') ? direct.promise : [] });
    await settle(); app.navigator.onLine = true; app.scan(ordinaryId); await app.online();
    const upload = app.calls.find(req => req.url.endsWith('/record/'));
    assert.equal(JSON.parse(upload.data).idUser, ordinaryId);
    const bulk = app.calls.find(req => req.url.endsWith('/sendLocalStorageToDB'));
    assert.deepEqual(JSON.parse(bulk.data), []);
    assert.equal(app.records().length, 1);
    direct.resolve(''); await settle();
});

test('acknowledged history is replaced by server state and legacy timestamps are recovered', async () => {
    const old = record('1', 'in', '1795514400000---test-device');
    const latest = record('1', 'out', 'new', '2026-11-24T11:00:00Z');
    const app = createApp({ online: true, records: [old, latest], respond: () => [latest] });
    await settle();
    assert.deepEqual(app.records(), [latest]);
    assert.equal(JSON.parse(app.calls[0].data)[0].timestamp, new Date(1795514400000).toISOString());
});

test('failed and malformed synchronization responses leave local records available for retry', async () => {
    const local = record('1', 'in', 'pending', '2026-11-24T11:00:00Z');
    const app = createApp({ online: true, records: [local], respond: () => '<html>login</html>' });
    await settle(); assert.deepEqual(app.records(), [local]);
    app.respond(() => [local]); await app.online();
    assert.equal(app.calls.length, 2); assert.deepEqual(app.records(), [local]);
});

test('corrupt storage does not lock synchronization or leave the camera loading', async () => {
    const app = createApp({ online: true, rawStorage: 'not-json' }); await settle();
    assert.match(app.status(), /Apunta la cámara/);
    app.storage.set(databaseKey, '[]'); await app.online();
    assert.equal(app.calls.length, 1);
});

test('a storage write failure displays a recoverable error without recording an entry', async () => {
    const app = createApp(); await settle(); app.failWrites(); app.scan('1');
    assert.match(app.status(), /No se ha podido guardar/);
    assert.equal(app.records().length, 0); assert.equal(app.calls.length, 0);
});

test('refresh waits for synchronization and does not reload while offline', async () => {
    const offline = createApp(); await settle(); await offline.click('refresh-button');
    assert.equal(offline.reloads(), 0); assert.match(offline.status(), /siguen guardadas/);
    const upload = deferred(); const app = createApp({ online: true, respond: () => upload.promise });
    await settle(); const refresh = app.click('refresh-button');
    assert.equal(app.reloads(), 0);
    upload.resolve([]); await refresh;
    assert.equal(app.reloads(), 1);
});

test('expired authentication redirects to login and keeps unsent scans', async () => {
    const local = record('1', 'in', 'pending', '2026-11-24T11:00:00Z');
    const app = createApp({ online: true, records: [local], respond: () => Promise.reject({ status: 401 }) });
    await settle(); assert.deepEqual(app.redirects, ['/login']); assert.deepEqual(app.records(), [local]);
});
