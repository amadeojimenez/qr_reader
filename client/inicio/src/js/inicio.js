$(document).ready(function () {
    const debugging = 'false'; // mobile, desktop, both, false
    const localdatabasename = 'talentday-qr-reader';
    const cookieName = 'talentday-qr-reader';
    const desperateMode = false;
    const participantQrs = JSON.parse(document.getElementById('participant-qrs').textContent);
    const audioValidated = new Audio('../sounds/valid.mp3');
    const audioUnvalidated = new Audio('../sounds/unvalid.mp3');
    const audioSignWaiver = new Audio('../sounds/sign_waiver.mp3');
    const videoElement = document.getElementById('video');
    const videoContainer = document.getElementById('video-container');
    const scanAreaElement = document.getElementById('scan-area');
    const statusElement = document.getElementById('status');
    const modeIndicator = document.getElementById('mode-indicator');
    const toggleModeButton = document.getElementById('toggle-mode-button');
    const unblockButton = document.getElementById('unblock-button');
    const extraButton = document.getElementById('extra-button');
    const buttonContainer = document.getElementById('button-container');
    const refreshButton = document.getElementById('refresh-button');
    const headerSection = document.getElementById('header-section');
    const sleepIcon = document.getElementById('sleep-icon');
    const versionButton = document.getElementById('scanner-version');
    const developerMenu = document.getElementById('developer-menu');
    const developerMenuStatus = document.getElementById('developer-menu-status');
    const deleteLocalScansButton = document.getElementById('delete-local-scans');
    const colors = { entrada: '#198754', salida: '#0e6698' };
    const opposite = { entrada: 'salida', salida: 'entrada' };
    const inFlightRecords = new Set();
    let idDevice;
    let lastReadQR = '';
    let inactivityTimeout;
    let sameQRTimeout;
    let mergeDatabasesTimer = null;
    let syncPromise = null;
    let localDatabaseRevision = 0;
    let versionTapCount = 0;
    let versionTapDeadline = 0;
    let isSleepMode = false;
    let isLandscape = false;
    let isScanning = false;
    let cameraState = 'idle';
    let scanMode = 'entrada';
    let log = () => {};

    if (debugging === 'mobile') {
        log = (...messages) => alert(messages.join(' '));
    } else if (debugging === 'desktop') {
        log = console.log.bind(console);
    } else if (debugging === 'both') {
        log = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent)
            ? (...messages) => alert(messages.join(' '))
            : console.log.bind(console);
    }

    function setidDevice() {
        const prefix = `${cookieName}=`;
        const cookie = document.cookie.split(';').map(value => value.trim())
            .find(value => value.startsWith(prefix));
        idDevice = cookie && cookie.slice(prefix.length);
        if (!idDevice) {
            idDevice = Math.random().toString(36).slice(2, 14);
            const expiration = new Date();
            expiration.setFullYear(expiration.getFullYear() + 1);
            document.cookie = `${prefix}${idDevice}; expires=${expiration.toUTCString()}; path=/; SameSite=Lax`;
        }
    }

    function getLocalDatabase() {
        const records = JSON.parse(localStorage.getItem(localdatabasename) || '[]');
        if (!Array.isArray(records) || records.some(record => !record || typeof record !== 'object')) {
            throw new Error('The local scan database is not a valid list of records');
        }
        return records;
    }

    function getRecordTime(record) {
        const timestamp = Date.parse(record.timestamp);
        if (Number.isFinite(timestamp)) return timestamp;
        const legacyHash = /^(\d{13})---/.exec(String(record.uniqueHash || ''));
        return legacyHash ? Number(legacyHash[1]) : 0;
    }

    function playAudio(audio) {
        try {
            const playback = audio.play();
            if (playback && typeof playback.catch === 'function') playback.catch(() => {});
        } catch (error) {
            log('Audio unavailable:', error);
        }
    }

    function handleAuthenticationError(error) {
        if (error.status === 401) window.location.assign('/login');
    }

    function setLastReadQR(qr) {
        lastReadQR = qr;
        clearTimeout(sameQRTimeout);
        sameQRTimeout = setTimeout(() => {
            if (lastReadQR === qr) lastReadQR = '';
        }, 5000);
    }

    function adjustScanArea() {
        const size = Math.min(window.innerWidth, window.innerHeight) * 0.75;
        scanAreaElement.style.width = `${size}px`;
        scanAreaElement.style.height = `${size}px`;
        scanAreaElement.style.top = `${(window.innerHeight - size) / 2}px`;
        scanAreaElement.style.left = `${(window.innerWidth - size) / 2}px`;
    }

    function resetInactivityTimer() {
        clearTimeout(inactivityTimeout);
        if (!isSleepMode && cameraState === 'ready') {
            inactivityTimeout = setTimeout(activateSleepMode, 60000);
        }
    }

    function blockScanner(message, color = 'rgba(255,0,0,0.5)', buttonText = 'Continuar', confirmation = null) {
        isScanning = false;
        scanAreaElement.style.backgroundColor = color;
        statusElement.textContent = message;
        unblockButton.style.display = 'flex';
        unblockButton.textContent = buttonText;
        buttonContainer.className = `d-flex justify-content-center ${confirmation ? 'two_buttons' : 'single_button'}`;
        if (confirmation) {
            extraButton.dataset.id = confirmation.id;
            extraButton.dataset.hash = confirmation.hash;
        } else {
            delete extraButton.dataset.id;
            delete extraButton.dataset.hash;
        }
    }

    function unblockScanner() {
        scanAreaElement.style.backgroundColor = 'transparent';
        statusElement.textContent = 'Apunta la cámara hacia el QR.';
        unblockButton.style.display = 'none';
        buttonContainer.className = 'd-flex justify-content-center single_button';
        delete extraButton.dataset.id;
        delete extraButton.dataset.hash;
        isScanning = cameraState === 'ready' && !isSleepMode && !isLandscape;
        resetInactivityTimer();
    }

    function activateSleepMode() {
        isSleepMode = true;
        isScanning = false;
        cameraState = 'stopped';
        clearTimeout(inactivityTimeout);
        videoContainer.style.display = 'none';
        headerSection.style.display = 'none';
        refreshButton.style.display = 'none';
        videoElement.style.display = 'none';
        scanAreaElement.style.display = 'none';
        statusElement.style.display = 'none';
        modeIndicator.style.display = 'none';
        toggleModeButton.style.display = 'none';
        sleepIcon.style.display = 'block';
        unblockButton.style.display = 'flex';
        unblockButton.textContent = 'Escanear';
        buttonContainer.className = 'd-flex justify-content-center single_button';
        document.body.classList.add('sleep-mode');
        qrScanner.stop();
    }

    function showScannerControls() {
        videoContainer.style.display = 'flex';
        headerSection.style.display = 'flex';
        refreshButton.style.display = 'flex';
        videoElement.style.display = 'block';
        scanAreaElement.style.display = 'block';
        statusElement.style.display = 'block';
        modeIndicator.style.display = 'block';
        toggleModeButton.style.display = 'flex';
        sleepIcon.style.display = 'none';
    }

    function exitSleepMode() {
        isSleepMode = false;
        document.body.classList.remove('sleep-mode');
        showScannerControls();
        adjustForOrientation();
        if (!isLandscape) startQrScanner();
        mergeLocalStorageWithDatabase();
    }

    function sendToDB(id, uniqueHash) {
        const inOrOut = scanMode === 'salida' ? 'out' : 'in';
        const records = getLocalDatabase();
        records.push({ id: String(id), inOrOut, uniqueHash, idDevice, timestamp: new Date().toISOString() });
        localStorage.setItem(localdatabasename, JSON.stringify(records));
        sendToServer(id, uniqueHash, inOrOut);
    }

    async function sendToServer(id, uniqueHash, inOrOut) {
        if (!navigator.onLine) return false;
        inFlightRecords.add(uniqueHash);
        try {
            await $.ajax({
                url: '/qrReader/record/',
                type: 'POST',
                contentType: 'application/json',
                timeout: 15000,
                data: JSON.stringify({ uniqueHash, idDevice, idUser: String(id), inOrOut }),
                headers: { 'X-Device-ID': idDevice }
            });
            return true;
        } catch (error) {
            handleAuthenticationError(error);
            console.error('Scan upload failed; the local record is preserved:', error);
            return false;
        } finally {
            inFlightRecords.delete(uniqueHash);
        }
    }

    function mergeDatabases(localData, serverData, submittedData) {
        if (!Array.isArray(serverData)) throw new Error('The server did not return a scan database');
        const acknowledged = new Set(submittedData.map(record => record.uniqueHash));
        const serverHashes = new Set(serverData.map(record => record.uniqueHash));
        const pending = localData.filter(record =>
            (record.idDevice === idDevice || !record.idDevice)
            && !acknowledged.has(record.uniqueHash)
            && !serverHashes.has(record.uniqueHash)
        );
        return [...serverData, ...pending];
    }

    function uploadAndRefreshLocalDb() {
        if (!navigator.onLine || developerMenu.open) return Promise.resolve(false);
        if (syncPromise) return syncPromise;
        const revision = localDatabaseRevision;
        // Defer reading storage until syncPromise is set, including when storage is invalid.
        syncPromise = Promise.resolve().then(async () => {
            const submitted = getLocalDatabase()
                .filter(record => (record.idDevice === idDevice || !record.idDevice)
                    && !inFlightRecords.has(record.uniqueHash))
                .map(record => {
                    const timestamp = getRecordTime(record);
                    return !record.timestamp && timestamp
                        ? { ...record, timestamp: new Date(timestamp).toISOString() }
                        : record;
                });
            const response = await $.ajax({
                url: '/qrReader/sendLocalStorageToDB',
                type: 'POST',
                contentType: 'application/json',
                dataType: 'json',
                timeout: 15000,
                headers: { 'X-Device-ID': idDevice },
                data: JSON.stringify(submitted)
            });
            // A response started before a local reset must not restore cleared scans.
            if (revision !== localDatabaseRevision) return false;
            // Read storage again: scans may have been added while the upload was pending.
            const merged = mergeDatabases(getLocalDatabase(), response, submitted);
            localStorage.setItem(localdatabasename, JSON.stringify(merged));
            return true;
        }).catch(error => {
            if (revision !== localDatabaseRevision) return false;
            handleAuthenticationError(error);
            console.error('Database synchronization failed; local records are preserved:', error);
            return false;
        }).finally(() => {
            syncPromise = null;
        });
        return syncPromise;
    }

    async function mergeLocalStorageWithDatabase() {
        if (!navigator.onLine || mergeDatabasesTimer || syncPromise) return;
        if (await uploadAndRefreshLocalDb()) {
            mergeDatabasesTimer = setTimeout(() => { mergeDatabasesTimer = null; }, 60000);
        }
    }

    function processQRValidation(idUser, qrStatus) {
        const uniqueHash = `${Date.now()}---${idDevice}`;
        const lastRecord = desperateMode ? null : getLocalDatabase()
            .filter(record => String(record.id) === idUser)
            .reduce((latest, record) => !latest || getRecordTime(record) >= getRecordTime(latest) ? record : latest, null);
        if (scanMode === 'entrada') {
            if (!lastRecord) {
                if (qrStatus === 'sign') return { message: 'must_sign', id: idUser, hash: uniqueHash };
                sendToDB(idUser, uniqueHash);
                return { message: 'ok' };
            }
            if (lastRecord.inOrOut === 'out') {
                sendToDB(idUser, uniqueHash);
                return { message: 'was_out' };
            }
            return { message: 'already_in' };
        }
        if ((lastRecord && lastRecord.inOrOut === 'in') || desperateMode) {
            sendToDB(idUser, uniqueHash);
            return { message: 'was_in' };
        }
        return { message: lastRecord ? 'already_out' : 'not_in' };
    }

    function handleResponse(response) {
        const green = 'rgba(0,255,0,0.4)';
        const blue = 'rgba(0,0,255,0.5)';
        if (scanMode === 'entrada') {
            switch (response.message) {
                case 'ok':
                    blockScanner('¡Bienvenid@!', green);
                    playAudio(audioValidated);
                    break;
                case 'was_out':
                    blockScanner('Este usuario había salido, puede entrar', green);
                    playAudio(audioValidated);
                    break;
                case 'already_in':
                    blockScanner('Esta persona ya ha entrado');
                    playAudio(audioUnvalidated);
                    break;
                case 'must_sign':
                    blockScanner('¡Esta persona debe firmar antes de entrar!', 'rgba(234,202,43,0.5)', 'Pendiente', response);
                    playAudio(audioSignWaiver);
                    break;
                default:
                    blockScanner('Error procesando QR!');
            }
        } else {
            switch (response.message) {
                case 'was_in':
                    blockScanner('Puede salir', blue);
                    playAudio(audioValidated);
                    break;
                case 'already_out':
                    blockScanner('Leer de entrada');
                    playAudio(audioUnvalidated);
                    break;
                case 'not_in':
                    blockScanner('No consta que hubiera entrado, leer de entrada');
                    playAudio(audioUnvalidated);
                    break;
                default:
                    blockScanner('Error procesando QR!');
            }
        }
    }

    const qrScanner = new QrScanner(videoElement, result => {
        const content = typeof result === 'string' ? result : result && result.data;
        if (!isScanning || developerMenu.open || typeof content !== 'string' || lastReadQR === content) return;
        resetInactivityTimer();
        setLastReadQR(content);
        isScanning = false;
        statusElement.textContent = 'Procesando QR...';
        const qrStatus = participantQrs[content];
        if (qrStatus !== 'ok' && qrStatus !== 'sign') {
            blockScanner('QR inválido!');
            playAudio(audioUnvalidated);
            return;
        }
        try {
            const id = new URL(content).pathname.split('/').pop();
            handleResponse(processQRValidation(id, qrStatus));
        } catch (error) {
            console.error('QR processing failed:', error);
            blockScanner('No se ha podido guardar la lectura. Comprueba el almacenamiento y vuelve a intentarlo.');
            playAudio(audioUnvalidated);
        }
    }, {
        highlightScanRegion: true,
        highlightCodeOutline: true,
        maxScansPerSecond: 3,
        returnDetailedScanResult: true
    });

    function showCameraError() {
        blockScanner('No se ha podido acceder a la cámara. Habilita los permisos y pulsa Reintentar.', undefined, 'Reintentar');
    }

    async function startQrScanner() {
        if (cameraState === 'starting' || isSleepMode || isLandscape) return false;
        cameraState = 'starting';
        isScanning = false;
        toggleModeButton.disabled = true;
        clearTimeout(inactivityTimeout);
        unblockButton.style.display = 'none';
        statusElement.textContent = 'Iniciando cámara...';
        try {
            await qrScanner.start();
            if (isSleepMode) {
                qrScanner.stop();
                cameraState = 'stopped';
                return false;
            }
            cameraState = 'ready';
            toggleModeButton.disabled = false;
            if (isLandscape) activateNoRotationMode();
            else unblockScanner();
            resetInactivityTimer();
            return true;
        } catch (error) {
            cameraState = 'error';
            isScanning = false;
            console.error('Camera initialization failed:', error);
            showCameraError();
            if (isLandscape) activateNoRotationMode();
            return false;
        }
    }

    function activateNoRotationMode() {
        headerSection.style.display = 'none';
        refreshButton.style.display = 'none';
        videoElement.style.display = 'none';
        scanAreaElement.style.display = 'none';
        statusElement.textContent = 'Desactiva la rotación automática o vuelve a rotar tu teléfono.';
        modeIndicator.style.display = 'none';
        toggleModeButton.style.display = 'none';
        unblockButton.style.display = 'none';
        isScanning = false;
    }

    function adjustForOrientation() {
        if (isSleepMode) return;
        const wasLandscape = isLandscape;
        isLandscape = window.innerWidth > window.innerHeight;
        if (isLandscape) {
            activateNoRotationMode();
        } else if (wasLandscape) {
            showScannerControls();
            if (cameraState === 'ready') unblockScanner();
            else if (cameraState === 'error') showCameraError();
            else if (cameraState !== 'starting') startQrScanner();
        }
    }

    versionButton.addEventListener('click', () => {
        const now = Date.now();
        if (now >= versionTapDeadline) {
            versionTapCount = 0;
            versionTapDeadline = now + 1500;
        }
        versionTapCount += 1;
        if (versionTapCount !== 4) return;

        versionTapCount = 0;
        versionTapDeadline = 0;
        developerMenuStatus.textContent = '';
        deleteLocalScansButton.disabled = false;
        developerMenu.showModal();
    });

    document.getElementById('close-developer-menu').addEventListener('click', () => developerMenu.close());

    deleteLocalScansButton.addEventListener('click', () => {
        if (!window.confirm('¿Eliminar las lecturas locales? Las que aún no se hayan sincronizado se perderán.')) return;
        try {
            localStorage.removeItem(localdatabasename);
        } catch (error) {
            console.error('Local scan history could not be deleted:', error);
            developerMenuStatus.textContent = 'No se pudieron eliminar las lecturas locales. Inténtalo de nuevo.';
            return;
        }
        localDatabaseRevision += 1;
        clearTimeout(sameQRTimeout);
        lastReadQR = '';
        if (cameraState === 'ready' && !isLandscape && !isSleepMode) unblockScanner();
        deleteLocalScansButton.disabled = true;
        developerMenuStatus.textContent = 'Lecturas locales eliminadas. Al salir del menú, la sincronización puede volver a cargar las lecturas del servidor.';
    });

    unblockButton.addEventListener('click', () => {
        if (isSleepMode) exitSleepMode();
        else if (cameraState !== 'ready') startQrScanner();
        else unblockScanner();
    });

    extraButton.addEventListener('click', function () {
        const { id, hash } = this.dataset;
        if (!id || !hash || scanMode !== 'entrada' || cameraState !== 'ready') return;
        try {
            sendToDB(id, hash);
            unblockScanner();
        } catch (error) {
            console.error('Confirmation could not be saved:', error);
            blockScanner('No se ha podido guardar la lectura. Comprueba el almacenamiento y vuelve a intentarlo.');
        }
    });

    toggleModeButton.addEventListener('click', () => {
        if (isSleepMode || isLandscape || cameraState !== 'ready') return;
        scanMode = opposite[scanMode];
        modeIndicator.textContent = scanMode.toUpperCase();
        modeIndicator.style.backgroundColor = colors[scanMode];
        scanAreaElement.style.borderColor = colors[scanMode];
        $(videoContainer).removeClass(opposite[scanMode]).addClass(scanMode);
        $(headerSection).removeClass(opposite[scanMode]).addClass(scanMode);
        toggleModeButton.style.backgroundColor = colors[opposite[scanMode]];
        toggleModeButton.innerHTML = scanMode === 'entrada'
            ? '<i class="fa-solid fa-right-from-bracket"></i>'
            : '<i class="fa-solid fa-person-walking"></i>';
        unblockScanner();
    });

    $(document).on('click', '#refresh-button', async () => {
        if (await uploadAndRefreshLocalDb()) {
            location.reload();
        } else {
            blockScanner('No se ha podido sincronizar. Las lecturas siguen guardadas en este dispositivo.');
        }
    });

    window.addEventListener('resize', () => {
        adjustScanArea();
        adjustForOrientation();
    });
    window.addEventListener('load', adjustForOrientation);
    window.addEventListener('online', () => {
        clearTimeout(mergeDatabasesTimer);
        mergeDatabasesTimer = null;
        mergeLocalStorageWithDatabase();
    });
    setInterval(mergeLocalStorageWithDatabase, 10000);

    setidDevice();
    if (desperateMode) alert('Modo emergencia activado');
    adjustScanArea();
    adjustForOrientation();
    startQrScanner();
    // Upload preserved offline scans before replacing the local view of the database.
    mergeLocalStorageWithDatabase();
});
