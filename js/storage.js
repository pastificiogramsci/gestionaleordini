// ============================================
// 💾 GESTIONE STORAGE (localStorage + Dropbox)
// ============================================

const Storage = {

    dropboxClient: null,
    dropboxAccessToken: null,
    dropboxRefreshToken: null,
    autoSyncInterval: null,
    lastLocalSave: {},
    ultimaRev: {},
    salvataggiInCorso: 0,
    aggiornamentoInCorso: false,
    aggiornamentoInSospeso: false,
    pullInterval: null,
    pullListenerAttivo: false,
    ascoltoAttivo: false,
    cursoreAscolto: null,
    controlloSospesoInterval: null,

    // ==========================================
    // INIZIALIZZAZIONE DROPBOX
    // ==========================================

    async initDropbox() {
        this.dropboxAccessToken = localStorage.getItem('dropboxAccessToken');
        this.dropboxRefreshToken = localStorage.getItem('dropboxRefreshToken');

        this.initLastLocalSave();

        if (this.dropboxAccessToken) {
            this.dropboxClient = new Dropbox.Dropbox({
                accessToken: this.dropboxAccessToken
            });

            this.startAutoSync();
        }

        await this.checkDropboxCallback();
    },

    startDropboxAuth() {
        const config = CONFIG.getDropboxConfig();
        const authUrl = `https://www.dropbox.com/oauth2/authorize?client_id=${config.clientId}&response_type=code&redirect_uri=${encodeURIComponent(config.redirectUri)}&token_access_type=offline`;
        window.location.href = authUrl;
    },

    async checkDropboxCallback() {
        const urlParams = new URLSearchParams(window.location.search);
        const code = urlParams.get('code');

        if (code) {
            try {
                const config = CONFIG.getDropboxConfig();
                const response = await fetch('https://api.dropboxapi.com/oauth2/token', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                    body: new URLSearchParams({
                        code: code,
                        grant_type: 'authorization_code',
                        client_id: config.clientId,
                        client_secret: config.clientSecret,
                        redirect_uri: config.redirectUri
                    })
                });

                const data = await response.json();

                if (data.access_token) {
                    this.dropboxAccessToken = data.access_token;
                    localStorage.setItem('dropboxAccessToken', data.access_token);

                    if (data.refresh_token) {
                        this.dropboxRefreshToken = data.refresh_token;
                        localStorage.setItem('dropboxRefreshToken', data.refresh_token);
                        console.log("✅ Refresh token salvato");
                    }

                    this.dropboxClient = new Dropbox.Dropbox({
                        accessToken: this.dropboxAccessToken
                    });

                    Utils.showToast("✅ Dropbox connesso!", "success");
                    window.history.replaceState({}, document.title, window.location.pathname);
                }
            } catch (error) {
                console.error("Errore auth Dropbox:", error);
                Utils.showToast("Errore connessione Dropbox", "error");
            }
        }
    },

    getDeviceId() {
        let deviceId = localStorage.getItem('deviceId');
        if (!deviceId) {
            deviceId = 'device_' + Math.random().toString(36).substr(2, 9) + '_' + Date.now();
            localStorage.setItem('deviceId', deviceId);
            console.log('📱 Device ID generato:', deviceId);
        }
        return deviceId;
    },

    async refreshAccessToken() {
        console.log("🔄 Rinnovo access token...");

        if (!this.dropboxRefreshToken) {
            console.warn("⚠️ Nessun refresh token disponibile");
            return null;
        }

        try {
            const config = CONFIG.getDropboxConfig();
            const response = await fetch("https://api.dropboxapi.com/oauth2/token", {
                method: "POST",
                headers: { "Content-Type": "application/x-www-form-urlencoded" },
                body: new URLSearchParams({
                    grant_type: "refresh_token",
                    refresh_token: this.dropboxRefreshToken,
                    client_id: config.clientId,
                    client_secret: config.clientSecret
                })
            });

            if (!response.ok) {
                console.error("❌ Errore rinnovo token");
                return null;
            }

            const data = await response.json();

            if (!data.access_token) {
                console.error("❌ Nessun token nella risposta");
                return null;
            }

            this.dropboxAccessToken = data.access_token;
            localStorage.setItem("dropboxAccessToken", data.access_token);

            if (data.refresh_token) {
                this.dropboxRefreshToken = data.refresh_token;
                localStorage.setItem("dropboxRefreshToken", data.refresh_token);
            }

            this.dropboxClient = new Dropbox.Dropbox({
                accessToken: this.dropboxAccessToken
            });

            console.log("✅ Token rinnovato con successo");
            return data.access_token;

        } catch (err) {
            console.error("❌ Errore rinnovo token:", err);
            return null;
        }
    },

    startAutoSync() {
        if (this.autoSyncInterval) {
            clearInterval(this.autoSyncInterval);
        }

        this.autoSyncInterval = setInterval(() => {
            this.syncAllToDropbox(true);
        }, 5 * 60 * 1000);

        console.log("✅ Auto-sync attivato (ogni 5 minuti)");

        // Aggiornamento automatico dagli altri dispositivi (ogni minuto)
        if (this.pullInterval) {
            clearInterval(this.pullInterval);
        }
        this.pullInterval = setInterval(() => {
            this.aggiornamentoAutomatico();
        }, 60 * 1000);

        // Ogni pochi secondi controlla (senza chiamare Dropbox) se c'è uno schermo da aggiornare
        // rimasto in attesa perché era aperta una finestra o si stava scrivendo
        if (this.controlloSospesoInterval) {
            clearInterval(this.controlloSospesoInterval);
        }
        this.controlloSospesoInterval = setInterval(() => {
            this.applicaAggiornamentoSospeso();
        }, 4000);

        // Ascolto quasi immediato: Dropbox avvisa appena un altro dispositivo salva qualcosa
        this.avviaAscoltoDropbox();

        // Quando si torna sull'app (telefono riacceso, scheda riaperta) aggiorna subito
        if (!this.pullListenerAttivo) {
            this.pullListenerAttivo = true;
            document.addEventListener('visibilitychange', () => {
                if (document.visibilityState === 'visible') {
                    this.aggiornamentoAutomatico();
                }
            });
        }
    },

    stopAutoSync() {
        if (this.autoSyncInterval) {
            clearInterval(this.autoSyncInterval);
            this.autoSyncInterval = null;
            console.log("⏸️ Auto-sync disattivato");
        }
        this.ascoltoAttivo = false;
    },

    async syncAllToDropbox(silent = false) {
        if (!this.dropboxClient) {
            if (!silent) console.log("⚠️ Dropbox non connesso");
            return;
        }

        try {
            if (!silent) console.log("🔄 Sync Dropbox...");

            const customers = CustomersModule.customers;
            const products = ProductsModule.products;
            const orders = OrdersModule.orders;
            const fidelity = FidelityModule.fidelityCustomers;
            const campaigns = CouponsModule.campaigns;

            // ✅ SALVA CON DELAY per evitare rate limit
            await this.saveDropbox(CONFIG.DROPBOX_PATHS.CUSTOMERS, customers);
            await this.delay(500); // 500ms tra ogni salvataggio

            await this.saveDropbox(CONFIG.DROPBOX_PATHS.PRODUCTS, products);
            await this.delay(500);

            await this.saveDropbox(CONFIG.DROPBOX_PATHS.ORDERS, orders);
            await this.delay(500);

            await this.saveDropbox(CONFIG.DROPBOX_PATHS.FIDELITY, fidelity);
            await this.delay(500);

            await this.saveDropbox(CONFIG.DROPBOX_PATHS.CAMPAIGNS, campaigns);

            if (!silent) {
                console.log("✅ Sync completato");
                localStorage.setItem('lastSync', new Date().toISOString());
            }
        } catch (error) {
            console.error("❌ Errore sync:", error);
        }
    },

    delay(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    },

    disconnectDropbox() {
        this.stopAutoSync();
        localStorage.removeItem('dropboxAccessToken');
        localStorage.removeItem('dropboxRefreshToken');
        this.dropboxClient = null;
        this.dropboxAccessToken = null;
        this.dropboxRefreshToken = null;
        Utils.showToast("📦 Dropbox disconnesso", "info");
    },

    // ==========================================
    // SALVATAGGIO DATI
    // ==========================================

    saveLocal(key, data) {
        try {
            localStorage.setItem(key, JSON.stringify(data));
            console.log(`💾 Salvato in localStorage: ${key}`);
            return true;
        } catch (error) {
            console.error("Errore salvataggio locale:", error);
            Utils.showToast("Errore salvataggio locale", "error");
            return false;
        }
    },

    loadLocal(key, defaultValue = null) {
        try {
            const data = localStorage.getItem(key);
            return data ? JSON.parse(data) : defaultValue;
        } catch (error) {
            console.error("Errore caricamento locale:", error);
            return defaultValue;
        }
    },

    // Comunica alla schermata in che stato è la sincronizzazione
    statoSync(stato, avviso = false) {
        this.ultimoStatoSync = stato;
        try {
            if (window.app && typeof window.app.mostraStatoSync === 'function') window.app.mostraStatoSync(stato, avviso);
        } catch (e) { /* solo grafica */ }
    },

    // ---- Salvataggi "in attesa": dati sul telefono non ancora arrivati su Dropbox ----
    letturaFallita: {},

    chiaveTracciata(key) {
        return Object.values(CONFIG.DROPBOX_PATHS).includes(key);
    },

    segnaInAttesa(key) {
        if (!this.chiaveTracciata(key)) return null;
        const gettone = Date.now() + ':' + Math.random();
        try { localStorage.setItem('inAttesa_' + key, gettone); } catch (e) { /* spazio pieno: pazienza */ }
        return gettone;
    },

    togliInAttesa(key, gettone) {
        if (!gettone) return;
        try {
            // Se nel frattempo c'è stato un altro salvataggio, resta "in attesa" per quello
            if (localStorage.getItem('inAttesa_' + key) === gettone) localStorage.removeItem('inAttesa_' + key);
        } catch (e) { /* niente */ }
    },

    inAttesa(key) {
        try { return !!localStorage.getItem('inAttesa_' + key); } catch (e) { return false; }
    },

    async saveDropbox(key, data, tentativo = 0) {
        const gettoneAttesa = this.segnaInAttesa(key);
        if (!this.dropboxClient) { this.statoSync('locale'); return; }

        this.salvataggiInCorso++;
        if (tentativo === 0) this.statoSync('lavoro');
        try {
            // 1. Crea metadata con timestamp e device info
            const metadata = {
                lastModified: new Date().toISOString(),
                deviceId: this.getDeviceId(),
                recordCount: Array.isArray(data) ? data.length : 0,
                version: '2.1'
            };

            console.log(`📦 Preparazione salvataggio ${key}:`, {
                records: metadata.recordCount,
                device: metadata.deviceId
            });

            // 2. Controlla se ci sono conflitti prima di salvare
            let dataToSave = data;
            let revAttuale = null;
            let letturaFallita = false;

            try {
                const existingData = await this.loadDropbox(key);
                if (!existingData && this.letturaFallita[key]) letturaFallita = true;
                revAttuale = existingData?.rev || null;

                if (existingData && existingData.metadata) {
                    const remoteTime = new Date(existingData.metadata.lastModified);
                    const localSaveTime = this.lastLocalSave[key]
                        ? new Date(this.lastLocalSave[key])
                        : new Date(0);

                    console.log(`🔍 Controllo conflitti per ${key}:`, {
                        remoto: remoteTime.toISOString(),
                        locale: localSaveTime.toISOString(),
                        remoteDevice: existingData.metadata.deviceId
                    });

                    // Se i dati remoti sono più recenti dell'ultimo nostro salvataggio locale
                    if (remoteTime >= localSaveTime) {
                        console.warn(`🔀 CONFLITTO RILEVATO su ${key}!`);
                        console.log('   Dati remoti più recenti, eseguo merge...');

                        // Fai merge dei dati
                        dataToSave = this.mergeData(key, data, existingData.data);

                        Utils.showToast(
                            `🔀 Dati sincronizzati con altro dispositivo`,
                            'info'
                        );
                    } else {
                        console.log('✅ Nessun conflitto, dati locali sono più recenti');
                    }
                }
            } catch (loadError) {
                // File non esiste ancora (409): si salva normalmente.
                // Altro errore di lettura: non si sa cosa c'è su Dropbox, quindi non lo si sovrascrive alla cieca.
                if (loadError.status !== 409) {
                    if (!(loadError && /Decryption/i.test(String(loadError.message)))) letturaFallita = true;
                    console.log('ℹ️ Impossibile controllare conflitti');
                }
            }

            if (letturaFallita) {
                // I dati restano sul telefono (segnati "in attesa") e si riprova più tardi
                throw { status: 0, message: 'Lettura di Dropbox non riuscita: salvataggio rimandato' };
            }

            // 2b. Dopo un merge, aggiorna anche la lista in memoria e il salvataggio locale
            if (dataToSave !== data && Array.isArray(data) && Array.isArray(dataToSave)) {
                data.splice(0, data.length, ...dataToSave);
                const nome = Object.entries(CONFIG.DROPBOX_PATHS).find(([, v]) => v === key)?.[0];
                if (nome && CONFIG.STORAGE_KEYS[nome]) {
                    this.saveLocal(CONFIG.STORAGE_KEYS[nome], data);
                }
            }

            // 3. Cripta e prepara payload con metadata
            const encryptedData = AuthManager.encrypt(dataToSave);
            if (!encryptedData) {
                console.error('❌ Errore crittografia');
                return;
            }

            const payload = {
                encrypted: true,
                version: '2.1',
                metadata: metadata,
                data: encryptedData
            };

            // 4. Salva su Dropbox
            const content = JSON.stringify(payload);
            const path = key.startsWith('/') ? key : `/${key}.json`;

            const rispostaUpload = await this.dropboxClient.filesUpload({
                path: path,
                contents: content,
                mode: revAttuale ? { '.tag': 'update', update: revAttuale } : 'overwrite',
                autorename: false
            });
            if (rispostaUpload && rispostaUpload.result) {
                this.ultimaRev[key] = rispostaUpload.result.rev;
            }

            // 4b. Arrivato su Dropbox: non è più "in attesa"
            this.togliInAttesa(key, gettoneAttesa);

            // 5. Aggiorna timestamp del salvataggio locale
            this.lastLocalSave[key] = new Date().toISOString();
            localStorage.setItem('lastLocalSave_' + key, this.lastLocalSave[key]);

            console.log(`✅ Salvato su Dropbox: ${key} (${metadata.recordCount} records)`);
            this.statoSync('ok');

        } catch (error) {
            console.error(`❌ Errore salvataggio Dropbox ${key}:`, error);

            // Un altro dispositivo ha salvato nel frattempo: rileggi, fai il merge e riprova
            if (error.status === 409 && tentativo < 4) {
                await this.delay(150 + Math.random() * 450);
                return await this.saveDropbox(key, data, tentativo + 1);
            }
            // Retry con token refresh se necessario
            if (error.status === 401 && this.dropboxRefreshToken) {
                const newToken = await this.refreshAccessToken();
                if (newToken) {
                    return await this.saveDropbox(key, data);
                }
            }
            this.statoSync(navigator.onLine === false ? 'offline' : 'errore', true);
        } finally {
            this.salvataggiInCorso--;
        }
    },

    // ==========================================
    // AGGIORNAMENTO AUTOMATICO DA ALTRI DISPOSITIVI
    // ==========================================

    // Scarica da Dropbox solo i file cambiati da un altro dispositivo e li unisce ai dati locali.
    // Restituisce true se qualcosa è cambiato.
    async aggiornaDaDropbox() {
        this.ultimoAggiornamentoOk = null; // null = non controllato, true = Dropbox ha risposto, false = non raggiungibile
        if (!this.dropboxClient || this.aggiornamentoInCorso || this.salvataggiInCorso > 0) return false;

        const moduli = {
            CUSTOMERS: () => (typeof CustomersModule !== 'undefined' ? CustomersModule.customers : null),
            PRODUCTS: () => (typeof ProductsModule !== 'undefined' ? ProductsModule.products : null),
            ORDERS: () => (typeof OrdersModule !== 'undefined' ? OrdersModule.orders : null),
            FIDELITY: () => (typeof FidelityModule !== 'undefined' ? FidelityModule.fidelityCustomers : null),
            CAMPAIGNS: () => (typeof CouponsModule !== 'undefined' ? CouponsModule.campaigns : null),
            SETTINGS: () => (typeof SettingsModule !== 'undefined' ? SettingsModule.items : null)
        };

        const firma = (lista) => JSON.stringify(
            [...lista].sort((a, b) => String(a.id || a.customerId).localeCompare(String(b.id || b.customerId)))
        );

        this.aggiornamentoInCorso = true;
        let cambiato = false;

        try {
            // Una sola richiesta: elenco dei file nella cartella con la loro versione
            const versioni = {};
            try {
                const raccogli = (r) => r.result.entries.forEach(e => {
                    if (e['.tag'] === 'file') versioni[e.path_lower] = e.rev;
                });
                let risposta = await this.dropboxClient.filesListFolder({ path: '' });
                raccogli(risposta);
                while (risposta.result.has_more) {
                    risposta = await this.dropboxClient.filesListFolderContinue({ cursor: risposta.result.cursor });
                    raccogli(risposta);
                }
                this.ultimoAggiornamentoOk = true;
            } catch (erroreElenco) {
                this.ultimoAggiornamentoOk = false;
                if (erroreElenco.status === 401 && this.dropboxRefreshToken) {
                    await this.refreshAccessToken();
                }
                return false;
            }

            for (const nome of Object.keys(moduli)) {
                // Se l'utente sta salvando, lascia stare: riproviamo al prossimo giro
                if (this.salvataggiInCorso > 0) break;

                const chiave = CONFIG.DROPBOX_PATHS[nome];
                const lista = moduli[nome]();
                if (!chiave || !Array.isArray(lista)) continue;

                try {
                    // File non ancora esistente, oppure nessuna novità
                    const revRemota = versioni[chiave.toLowerCase()];
                    if (!revRemota || revRemota === this.ultimaRev[chiave]) continue;

                    const remoto = await this.loadDropbox(chiave);
                    if (!remoto || !Array.isArray(remoto.data)) continue;

                    // Se nel frattempo è partito un salvataggio, rinuncia e riprova più tardi
                    if (this.salvataggiInCorso > 0) break;

                    const unito = this.mergeData(chiave, lista, remoto.data);
                    this.ultimaRev[chiave] = remoto.rev;

                    if (firma(unito) !== firma(lista)) {
                        lista.splice(0, lista.length, ...unito);
                        if (CONFIG.STORAGE_KEYS[nome]) {
                            this.saveLocal(CONFIG.STORAGE_KEYS[nome], lista);
                        }
                        cambiato = true;
                    }
                } catch (erroreFile) {
                    if (erroreFile.status === 401 && this.dropboxRefreshToken) {
                        await this.refreshAccessToken();
                        break;
                    }
                    // File non ancora esistente (409) o errore di rete: si riprova al prossimo giro
                }
            }
        } finally {
            this.aggiornamentoInCorso = false;
        }

        return cambiato;
    },

    // Elenco dei dati in memoria, per nome
    elencoDati() {
        return {
            CUSTOMERS: () => (typeof CustomersModule !== 'undefined' ? CustomersModule.customers : null),
            PRODUCTS: () => (typeof ProductsModule !== 'undefined' ? ProductsModule.products : null),
            ORDERS: () => (typeof OrdersModule !== 'undefined' ? OrdersModule.orders : null),
            FIDELITY: () => (typeof FidelityModule !== 'undefined' ? FidelityModule.fidelityCustomers : null),
            CAMPAIGNS: () => (typeof CouponsModule !== 'undefined' ? CouponsModule.campaigns : null),
            SETTINGS: () => (typeof SettingsModule !== 'undefined' ? SettingsModule.items : null)
        };
    },

    // Ritenta l'invio su Dropbox di ciò che era rimasto solo sul telefono (rete assente, pagina chiusa, ecc.)
    async riprovaInSospeso() {
        if (!this.dropboxClient || this.salvataggiInCorso > 0) return;
        const dati = this.elencoDati();
        for (const nome of Object.keys(dati)) {
            const chiave = CONFIG.DROPBOX_PATHS[nome];
            if (!chiave || !this.inAttesa(chiave)) continue;
            const lista = dati[nome]();
            if (!Array.isArray(lista)) continue;
            await this.saveDropbox(chiave, lista);
        }
    },

    // Aggiorna i dati e, se è il momento giusto, ridisegna la schermata
    async aggiornamentoAutomatico() {
        try {
            // App in secondo piano (scheda nascosta, telefono in tasca): nessuna richiesta
            if (document.visibilityState === 'hidden') return;

            await this.riprovaInSospeso();

            const cambiato = await this.aggiornaDaDropbox();
            if (cambiato) {
                this.aggiornamentoInSospeso = true;
            }
            if (this.ultimoAggiornamentoOk === false) {
                // Dropbox non ha risposto: niente falso "sincronizzato"
                if (this.salvataggiInCorso === 0) this.statoSync(navigator.onLine === false ? 'offline' : 'errore');
            } else if (this.ultimoAggiornamentoOk === true && this.dropboxClient && this.salvataggiInCorso === 0) {
                this.statoSync('ok');
            }

            this.applicaAggiornamentoSospeso();
        } catch (errore) {
            console.error('❌ Errore aggiornamento automatico:', errore);
            this.statoSync(navigator.onLine === false ? 'offline' : 'errore');
        }
    },

    // Ridisegna la schermata se ci sono novità in attesa e il momento è giusto (nessuna chiamata a Dropbox)
    applicaAggiornamentoSospeso() {
        if (!this.aggiornamentoInSospeso || !window.app || typeof window.app.refresh !== 'function') {
            return;
        }
        if (document.visibilityState === 'hidden') return;

        // Non toccare lo schermo se c'è una finestra aperta o si sta scrivendo
        const modaleAperta = document.querySelector('.modal:not(.hidden)');
        const campo = document.activeElement;
        const staScrivendo = campo && ['INPUT', 'TEXTAREA', 'SELECT'].includes(campo.tagName);

        if (modaleAperta || staScrivendo) return;

        this.aggiornamentoInSospeso = false;
        window.app.refresh();
        Utils.showToast('🔄 Nuovi dati da un altro dispositivo', 'info');
    },

    // Resta in ascolto di Dropbox: appena un altro dispositivo salva, aggiorna subito.
    // (Se l'ascolto non funziona, resta comunque il controllo di sicurezza ogni minuto.)
    async avviaAscoltoDropbox() {
        if (this.ascoltoAttivo) return;
        this.ascoltoAttivo = true;
        let errori = 0;

        try {
            while (this.dropboxClient && this.ascoltoAttivo) {
                try {
                    // App in secondo piano: niente ascolto, si riprova tra poco
                    if (document.visibilityState === 'hidden') {
                        await this.delay(5000);
                        continue;
                    }

                    if (!this.cursoreAscolto) {
                        const iniziale = await this.dropboxClient.filesListFolderGetLatestCursor({ path: '' });
                        this.cursoreAscolto = iniziale.result.cursor;
                    }

                    const attesa = await this.dropboxClient.filesListFolderLongpoll({
                        cursor: this.cursoreAscolto,
                        timeout: 90
                    });
                    errori = 0;

                    if (attesa.result.changes) {
                        // Sposta in avanti il punto di ascolto, poi scarica le novità
                        let passo = await this.dropboxClient.filesListFolderContinue({ cursor: this.cursoreAscolto });
                        this.cursoreAscolto = passo.result.cursor;
                        while (passo.result.has_more) {
                            passo = await this.dropboxClient.filesListFolderContinue({ cursor: this.cursoreAscolto });
                            this.cursoreAscolto = passo.result.cursor;
                        }
                        await this.aggiornamentoAutomatico();

                        // Se in quel momento si stava salvando, riprova subito dopo
                        if (this.salvataggiInCorso > 0) {
                            await this.delay(1500);
                            await this.aggiornamentoAutomatico();
                        }
                    }

                    if (attesa.result.backoff) {
                        await this.delay(attesa.result.backoff * 1000);
                    }
                } catch (erroreAscolto) {
                    errori++;
                    this.cursoreAscolto = null;
                    if (erroreAscolto && erroreAscolto.status === 401 && this.dropboxRefreshToken) {
                        try { await this.refreshAccessToken(); } catch (e) { /* si riprova */ }
                    }
                    await this.delay(Math.min(60000, 5000 * errori));
                }
            }
        } finally {
            this.ascoltoAttivo = false;
        }
    },

    // Quando due copie dello stesso ordine sono diverse, tiene la più recente
    // ma recupera i segni "preparato / non preparato" fatti più di recente dall'altra copia.
    // Così due persone che preparano prodotti diversi dello stesso ordine non si cancellano a vicenda.
    riconciliaPreparazione(vincente, altro) {
        if (!vincente || !altro || !Array.isArray(vincente.items) || !Array.isArray(altro.items)) {
            return vincente;
        }

        let cambiato = false;
        const items = vincente.items.map((it, i) => {
            const o = altro.items[i];
            if (!o || o.productId !== it.productId) return it;

            const tIt = new Date(it.preparedAt || 0).getTime();
            const tO = new Date(o.preparedAt || 0).getTime();

            if (tO > tIt) {
                if (o.prepared !== it.prepared) cambiato = true;
                return { ...it, prepared: o.prepared, preparedAt: o.preparedAt };
            }
            return it;
        });

        if (!cambiato) return vincente;

        const risultato = { ...vincente, items };

        // Se ora tutti i prodotti sono preparati e l'ordine era "in preparazione", è pronto
        if (risultato.status === 'in_preparation' && items.length > 0 && items.every(i => i.prepared)) {
            risultato.status = 'ready';
        }

        return risultato;
    },

    mergeData(key, localData, remoteData) {
        // Se non sono array, usa i dati locali (più sicuro)
        if (!Array.isArray(localData) || !Array.isArray(remoteData)) {
            console.log('⚠️ Dati non sono array, uso versione locale');
            return localData;
        }

        console.log(`🔀 MERGE ${key}:`);
        console.log(`   Locale: ${localData.length} records`);
        console.log(`   Remoto: ${remoteData.length} records`);

        // ✅ NUOVO: Determina quale campo ID usare
        const getItemId = (item) => {
            // Fidelity usa customerId, altri usano id
            return item.id || item.customerId || null;
        };

        // Usa Map per merge efficiente
        const merged = new Map();

        // 1. Aggiungi tutti i records remoti
        remoteData.forEach(item => {
            const itemId = getItemId(item);
            if (itemId) {
                merged.set(itemId, {
                    ...item,
                    _source: 'remote'
                });
            } else {
                console.warn('⚠️ Record remoto senza ID:', item);
            }
        });

        // 2. Aggiungi/aggiorna con records locali
        let added = 0;
        let updated = 0;
        let kept = 0;

        localData.forEach(item => {
            const itemId = getItemId(item);

            if (!itemId) {
                console.warn('⚠️ Record locale senza ID, lo aggiungo comunque');
                merged.set(Math.random().toString(), {
                    ...item,
                    _source: 'local'
                });
                added++;
                return;
            }

            const existing = merged.get(itemId);

            if (!existing) {
                // Nuovo record locale che non esiste in remoto
                merged.set(itemId, {
                    ...item,
                    _source: 'local'
                });
                added++;
                console.log(`   ➕ Aggiunto nuovo: ${itemId.substring(0, 8)}...`);
            } else {
                // Record esiste in entrambi - usa il più recente
                const localTime = new Date(item.updatedAt || item.createdAt || 0);
                const remoteTime = new Date(existing.updatedAt || existing.createdAt || 0);

                if (localTime > remoteTime) {
                    merged.set(itemId, {
                        ...this.riconciliaPreparazione(item, existing),
                        _source: 'local'
                    });
                    updated++;
                    console.log(`   ✏️ Aggiornato: ${itemId.substring(0, 8)}... (locale più recente)`);
                } else if (localTime.getTime() === remoteTime.getTime()) {
                    // Stesso timestamp - usa locale per sicurezza
                    merged.set(itemId, {
                        ...this.riconciliaPreparazione(item, existing),
                        _source: 'local'
                    });
                    kept++;
                } else {
                    // Remoto più recente, mantieni quello (recuperando i segni di preparazione locali più recenti)
                    merged.set(itemId, {
                        ...this.riconciliaPreparazione(existing, item),
                        _source: 'remote'
                    });
                    kept++;
                    console.log(`   ⏸️ Mantenuto remoto: ${itemId.substring(0, 8)}... (remoto più recente)`);
                }
            }
        });

        // 3. Rimuovi metadata _source
        const result = Array.from(merged.values()).map(item => {
            const { _source, ...clean } = item;
            return clean;
        });

        console.log(`✅ MERGE COMPLETATO:`);
        console.log(`   Totale: ${result.length} records`);
        console.log(`   Aggiunti: ${added} | Aggiornati: ${updated} | Mantenuti: ${kept}`);

        return result;
    },

    async loadDropbox(key) {
        this.letturaFallita[key] = false;
        if (!this.dropboxClient) return null;

        try {
            const path = key.startsWith('/') ? key : `/${key}.json`;
            const response = await this.dropboxClient.filesDownload({ path });

            const reader = new FileReader();
            return new Promise((resolve, reject) => {
                reader.onload = () => {
                    try {
                        const parsedData = JSON.parse(reader.result);

                        // Salva metadata se presente
                        if (parsedData.metadata) {
                            console.log(`📥 Caricato da Dropbox con metadata:`, {
                                key: key,
                                records: parsedData.metadata.recordCount,
                                lastModified: parsedData.metadata.lastModified,
                                device: parsedData.metadata.deviceId
                            });
                        }

                        if (parsedData.encrypted) {
                            const decrypted = AuthManager.decrypt(parsedData.data);
                            if (!decrypted) {
                                console.error('❌ Errore decrittazione');
                                reject(new Error('Decryption failed'));
                                return;
                            }

                            // Ritorna oggetto con data E metadata
                            resolve({
                                data: decrypted,
                                metadata: parsedData.metadata || null,
                                rev: response.result.rev
                            });
                        } else {
                            // Vecchio formato senza metadata
                            resolve({
                                data: parsedData,
                                metadata: null,
                                rev: response.result.rev
                            });
                        }
                    } catch (e) {
                        reject(e);
                    }
                };
                reader.onerror = reject;
                reader.readAsText(response.result.fileBlob);
            });
        } catch (error) {
            if (error.status === 409) {
                console.log(`📦 File ${key} non esiste ancora`);
                return null;
            }

            if (error.status === 401 && this.dropboxRefreshToken) {
                const newToken = await this.refreshAccessToken();
                if (newToken) {
                    return await this.loadDropbox(key);
                }
            }

            console.error(`❌ Errore caricamento ${key}:`, error);
            this.letturaFallita[key] = true;
            return null;
        }
    },

    // ==========================================
    // FUNZIONI COMODE
    // ==========================================

    async saveOrders(orders) {
        this.saveLocal(CONFIG.STORAGE_KEYS.ORDERS, orders);
        await this.saveDropbox(CONFIG.DROPBOX_PATHS.ORDERS, orders);
    },

    async loadOrders() {
        const cloudData = await this.loadDropbox(CONFIG.DROPBOX_PATHS.ORDERS);
        if (cloudData) return cloudData;
        return this.loadLocal(CONFIG.STORAGE_KEYS.ORDERS, []);
    },

    async saveCustomers(customers) {
        this.saveLocal(CONFIG.STORAGE_KEYS.CUSTOMERS, customers);
        await this.saveDropbox(CONFIG.DROPBOX_PATHS.CUSTOMERS, customers);
    },

    async loadCustomers() {
        const cloudData = await this.loadDropbox(CONFIG.DROPBOX_PATHS.CUSTOMERS);
        if (cloudData) return cloudData;
        return this.loadLocal(CONFIG.STORAGE_KEYS.CUSTOMERS, []);
    },

    async saveProducts(products) {
        this.saveLocal(CONFIG.STORAGE_KEYS.PRODUCTS, products);
        await this.saveDropbox(CONFIG.DROPBOX_PATHS.PRODUCTS, products);
    },

    async loadProducts() {
        const cloudData = await this.loadDropbox(CONFIG.DROPBOX_PATHS.PRODUCTS);
        if (cloudData) return cloudData;
        return this.loadLocal(CONFIG.STORAGE_KEYS.PRODUCTS, []);
    },

    async saveFidelity(fidelityData) {
        this.saveLocal(CONFIG.STORAGE_KEYS.FIDELITY, fidelityData);
        await this.saveDropbox(CONFIG.DROPBOX_PATHS.FIDELITY, fidelityData);
    },

    async loadFidelity() {
        const cloudData = await this.loadDropbox(CONFIG.DROPBOX_PATHS.FIDELITY);
        if (cloudData) return cloudData;
        return this.loadLocal(CONFIG.STORAGE_KEYS.FIDELITY, []);
    },

    async saveCampaigns(campaigns) {
        this.saveLocal(CONFIG.STORAGE_KEYS.CAMPAIGNS, campaigns);
        this.lastLocalSave[CONFIG.STORAGE_KEYS.CAMPAIGNS] = new Date().toISOString();
        await this.saveDropbox(CONFIG.DROPBOX_PATHS.CAMPAIGNS, campaigns);
    },

    async loadCampaigns() {
        const result = await this.loadDropbox(CONFIG.DROPBOX_PATHS.CAMPAIGNS);
        if (result?.data) {
            const localCampaigns = this.loadLocal(CONFIG.STORAGE_KEYS.CAMPAIGNS, []);
            if (localCampaigns.length > 0) {
                const merged = this.mergeData(
                    CONFIG.STORAGE_KEYS.CAMPAIGNS,
                    localCampaigns,
                    result.data
                );
                return merged;
            }
            return result.data;
        }
        return this.loadLocal(CONFIG.STORAGE_KEYS.CAMPAIGNS, []);
    },

    // ==========================================
    // INIZIALIZZAZIONE TIMESTAMP LOCALI
    // ==========================================

    initLastLocalSave() {
        // Recupera i timestamp salvati in localStorage
        const keys = [
            CONFIG.STORAGE_KEYS.ORDERS,
            CONFIG.STORAGE_KEYS.CUSTOMERS,
            CONFIG.STORAGE_KEYS.PRODUCTS,
            CONFIG.STORAGE_KEYS.FIDELITY,
            CONFIG.STORAGE_KEYS.CAMPAIGNS
        ];

        keys.forEach(key => {
            const saved = localStorage.getItem('lastLocalSave_' + key);
            if (saved) {
                this.lastLocalSave[key] = saved;
            }
        });

        console.log('📅 Timestamp locali recuperati:', this.lastLocalSave);
    },

    // ==========================================
    // COUNTER CENTRALIZZATO CON LOCK
    // ==========================================

    async getNextOrderNumber(deliveryDate) {
        if (!this.dropboxClient) {
            console.warn('⚠️ Dropbox non disponibile, uso counter locale');
            return this.getNextOrderNumberLocal(deliveryDate);
        }

        const maxRetries = 10;
        const lockKey = `/counters/lock_orders_${deliveryDate}.json`;
        const counterKey = `/counters/orders_${deliveryDate}.json`;

        for (let attempt = 0; attempt < maxRetries; attempt++) {
            try {
                // 1. Prova a creare il LOCK
                const lockAcquired = await this.acquireLock(lockKey);

                if (!lockAcquired) {
                    console.log(`🔒 Lock occupato, aspetto... (tentativo ${attempt + 1}/${maxRetries})`);
                    await this.delay(200 + (attempt * 100));
                    continue;
                }

                console.log(`🟢 Lock acquisito!`);

                try {
                    // 2. Leggi counter
                    let counter = await this.loadDropbox(counterKey);
                    let currentNumber = null;

                    if (counter?.data?.number) {
                        currentNumber = counter.data.number;
                        console.log(`📥 Counter esistente per ${deliveryDate}: ${currentNumber}`);
                    } else {
                        // ✅ NUOVO: Inizializza counter contando ordini esistenti
                        console.log(`🆕 Counter non esiste, conto ordini esistenti per ${deliveryDate}...`);
                        currentNumber = this.countExistingOrders(deliveryDate) + 1;
                        console.log(`📊 Trovati ${currentNumber - 1} ordini esistenti, parto da ${currentNumber}`);
                    }

                    console.log(`🎫 Counter per ${deliveryDate}: assegno numero ${currentNumber}`);

                    // 3. Incrementa e salva
                    const newCounter = {
                        number: currentNumber + 1,
                        lastUpdate: new Date().toISOString(),
                        initialized: true
                    };

                    await this.saveDropbox(counterKey, newCounter);

                    console.log(`✅ Counter aggiornato → prossimo sarà ${currentNumber + 1}`);

                    // 4. Rilascia il lock
                    await this.releaseLock(lockKey);

                    return currentNumber;

                } catch (error) {
                    await this.releaseLock(lockKey);
                    throw error;
                }

            } catch (error) {
                console.error(`❌ Errore tentativo ${attempt + 1}:`, error);

                if (attempt === maxRetries - 1) {
                    console.error('❌ Troppi tentativi, uso counter locale');
                    Utils.showToast('⚠️ Numero ordine calcolato senza Dropbox: controlla che non sia ripetuto', 'error');
                    return this.getNextOrderNumberLocal(deliveryDate);
                }
            }
        }

        return this.getNextOrderNumberLocal(deliveryDate);
    },

    // ✅ NUOVO METODO: Conta ordini esistenti
    countExistingOrders(deliveryDate) {
        let count = 0;

        // Conta negli ordini in memoria
        if (window.OrdersModule && Array.isArray(window.OrdersModule.orders)) {
            count = window.OrdersModule.lista().filter(o => o.deliveryDate === deliveryDate).length;
        }

        console.log(`📊 Ordini esistenti per ${deliveryDate}: ${count}`);
        return count;
    },

    async acquireLock(lockKey, timeout = 30000) {
        try {
            const lockData = {
                deviceId: this.getDeviceId(),
                timestamp: Date.now(),
                expires: Date.now() + timeout
            };

            const existing = await this.loadDropbox(lockKey);

            if (existing?.data) {
                const lockAge = Date.now() - existing.data.timestamp;
                if (lockAge < timeout) {
                    return false;
                }

                // Lock scaduto: lo elimina solo se nessuno l'ha già sostituito nel frattempo
                console.log('🔓 Lock scaduto, lo sostituisco');
                try {
                    await this.dropboxClient.filesDeleteV2({ path: lockKey, parent_rev: existing.rev });
                } catch (erroreCancellazione) {
                    return false;
                }
            }

            // Crea il lock solo se non esiste già: Dropbox rifiuta il secondo tentativo
            return await this.creaSeNonEsiste(lockKey, lockData);

        } catch (error) {
            console.error('❌ Errore acquisizione lock:', error);
            return false;
        }
    },

    // Crea un file solo se non esiste già. Restituisce false se qualcuno l'ha creato prima
    async creaSeNonEsiste(key, data) {
        const encryptedData = AuthManager.encrypt(data);
        if (!encryptedData) return false;

        const payload = {
            encrypted: true,
            version: '2.1',
            metadata: {
                lastModified: new Date().toISOString(),
                deviceId: this.getDeviceId(),
                recordCount: 0,
                version: '2.1'
            },
            data: encryptedData
        };

        try {
            const risposta = await this.dropboxClient.filesUpload({
                path: key.startsWith('/') ? key : `/${key}.json`,
                contents: JSON.stringify(payload),
                mode: { '.tag': 'add' },
                autorename: false
            });
            if (risposta && risposta.result) {
                this.ultimaRev[key] = risposta.result.rev;
            }
            return true;
        } catch (error) {
            if (error.status === 409) return false;
            throw error;
        }
    },

    async releaseLock(lockKey) {
        try {
            await this.dropboxClient.filesDeleteV2({ path: lockKey });
            console.log('🔓 Lock rilasciato');
        } catch (error) {
            console.log('🔓 Lock già rilasciato o non esistente');
        }
    },

    delay(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    },

    getNextOrderNumberLocal(deliveryDate) {
        const ordersOnDate = [];

        if (window.OrdersModule && Array.isArray(window.OrdersModule.orders)) {
            ordersOnDate.push(...window.OrdersModule.lista().filter(o => o.deliveryDate === deliveryDate));
        }

        const existingNumbers = ordersOnDate
            .map(o => {
                const match = o.orderNumber?.match(/^(\d+)-/);
                return match ? parseInt(match[1]) : 0;
            })
            .filter(n => !isNaN(n) && n > 0);

        const nextNumber = existingNumbers.length > 0
            ? Math.max(...existingNumbers) + 1
            : 1;

        console.log(`🎫 Counter locale per ${deliveryDate}: ${nextNumber}`);
        return nextNumber;
    }

};

window.Storage = Storage;
console.log("✅ Storage caricato con merge intelligente v2.1");
