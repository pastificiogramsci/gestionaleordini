// ============================================
// 🎯 APP PRINCIPALE - COORDINATORE
// ============================================

const App = {

    initialized: false,
    currentTab: 'dashboard',
    isProcessing: false,
    openPreparationItems: new Set(),
    prepVista: "prodotto",
    openOrderDays: new Set(),

    // ==========================================
    // INIZIALIZZAZIONE
    // ==========================================

    async init() {
        console.log("🚀 Inizializzazione App...");

        try {
            this.updateLoaderStatus("Controllo autenticazione...");

            // 1. Callback Dropbox
            const urlParams = new URLSearchParams(window.location.search);
            if (urlParams.get('code')) {
                console.log("🔵 Trovato code Dropbox, processo callback...");
                await Storage.checkDropboxCallback();
            }

            // 2. Controlla autenticazione
            if (!AuthManager.init()) {
                console.log("🔒 Autenticazione richiesta");
                this.hideLoader();
                return;
            }

            console.log("✅ Autenticato");
            this.hideAuthScreen();

            // 3. Inizializza Storage e Dropbox
            this.updateLoaderStatus("Connessione a Dropbox...");
            await Storage.initDropbox();

            // 4. Carica i dati: da Dropbox se risponde, altrimenti quelli salvati sul telefono
            this.updateLoaderStatus("Download dati da cloud...");
            let cloud = null;
            if (Storage.dropboxClient) {
                // Una lettura che fallisce non deve mai bloccare l'apertura né svuotare i dati
                const leggi = async (chiave) => {
                    try { return await Storage.loadDropbox(chiave); } catch (e) { return null; }
                };
                const P = CONFIG.DROPBOX_PATHS;
                const [c1, c2, c3, c4, c5] = await Promise.all([
                    leggi(P.CUSTOMERS), leggi(P.PRODUCTS), leggi(P.ORDERS), leggi(P.FIDELITY), leggi(P.CAMPAIGNS)
                ]);
                cloud = { CUSTOMERS: c1, PRODUCTS: c2, ORDERS: c3, FIDELITY: c4, CAMPAIGNS: c5 };
            }
            this.caricaDatiIniziali(cloud);

            // 5. Inizializza moduli
            this.updateLoaderStatus("Caricamento moduli...");
            await this.initModules();

            // Se qualcosa era rimasto solo sul telefono, lo si manda ora su Dropbox (senza far aspettare)
            Storage.riprovaInSospeso().catch(() => {});

            // 6. Setup UI
            this.updateLoaderStatus("Preparazione interfaccia...");
            this.setupUI();

            // Chiudi dropdown clienti quando clicchi fuori
            document.addEventListener('click', (e) => {
                const searchInput = document.getElementById('order-customer-search');
                const listContainer = document.getElementById('order-customer-list');

                if (searchInput && listContainer &&
                    !searchInput.contains(e.target) &&
                    !listContainer.contains(e.target)) {
                    listContainer.classList.add('hidden');
                }
            });

            // 7. Carica tab iniziale
            this.switchTab('dashboard');
            this.loadDashboard();

            this.initialized = true;
            console.log("✅ App inizializzata con successo!");

            // 8. NASCONDI LOADER
            this.hideLoader();
            Utils.showToast("✅ App caricata con successo!", "success");

        } catch (error) {
            console.error("❌ Errore inizializzazione:", error);
            this.hideLoader();
            Utils.showToast("Errore caricamento app", "error");
        }
    },

    updateLoaderStatus(message) {
        const statusEl = document.getElementById('loader-status');
        if (statusEl) statusEl.textContent = message;
    },

    hideLoader() {
        const loader = document.getElementById('app-loader');
        if (loader) loader.style.display = 'none';
    },

    // Mette in memoria i dati all'apertura.
    //  - Dropbox non risponde o il file non c'è ancora  -> si usano i dati salvati sul telefono
    //  - ci sono modifiche del telefono non ancora su Dropbox -> si UNISCONO a quelle di Dropbox (niente perso)
    //  - altrimenti si usano i dati di Dropbox, come prima (così le cancellazioni fatte da un altro telefono restano)
    caricaDatiIniziali(cloud) {
        const estrai = (x) => {
            if (!x) return null;
            if (x.data && Array.isArray(x.data)) return x.data;
            if (Array.isArray(x)) return x;
            return null;
        };
        const destinazioni = {
            CUSTOMERS: (v) => { CustomersModule.customers = v; },
            PRODUCTS: (v) => { ProductsModule.products = v; },
            ORDERS: (v) => { OrdersModule.orders = v; },
            FIDELITY: (v) => { FidelityModule.fidelityCustomers = v; },
            CAMPAIGNS: (v) => { CouponsModule.campaigns = v; }
        };

        for (const nome of Object.keys(destinazioni)) {
            const chiaveDropbox = CONFIG.DROPBOX_PATHS[nome];
            const chiaveLocale = CONFIG.STORAGE_KEYS[nome];
            const salvato = Storage.loadLocal(chiaveLocale, []);
            const locale = Array.isArray(salvato) ? salvato : [];
            const remoto = estrai(cloud ? cloud[nome] : null);

            let risultato;
            if (!remoto) {
                risultato = locale;
            } else if (Storage.inAttesa(chiaveDropbox) || (remoto.length === 0 && locale.length > 0)) {
                risultato = Storage.mergeData(chiaveDropbox, locale, remoto);
            } else {
                risultato = remoto;
            }

            destinazioni[nome](risultato);
            if (risultato !== locale) Storage.saveLocal(chiaveLocale, risultato);
            console.log(`📥 ${nome}: ${risultato.length} (${!remoto ? 'dal telefono' : (risultato === remoto ? 'da Dropbox' : 'uniti')})`);
        }
    },

    // Inizializza tutti i moduli
    async initModules() {
        console.log("📦 Caricamento moduli...");

        // ⚠️ I dati sono già stati caricati da Dropbox, NON ricaricare!
        // Verifica solo che i dati siano presenti
        console.log(`📋 ${CustomersModule.customers?.length || 0} clienti già caricati`);
        console.log(`📋 ${ProductsModule.products?.length || 0} prodotti già caricati`);
        console.log(`📋 ${OrdersModule.orders?.length || 0} ordini già caricati`);
        console.log(`📋 ${FidelityModule.fidelityCustomers?.length || 0} clienti fidelity già caricati`);
        console.log(`📋 ${CouponsModule.campaigns?.length || 0} campagne già caricate`);

        // Impostazioni condivise (bollini / coupon online attivi o sospesi)
        await SettingsModule.init();

        // Indicatore "sincronizzato" in alto
        this.avviaIndicatoreSync();

        // Inizializza solo QRModule che non carica dati
        if (QRModule) QRModule.init();

        console.log("✅ Tutti i moduli caricati");
    },

    handleLogin(event) {
        event.preventDefault();

        const password = document.getElementById('login-password').value;
        const remember = document.getElementById('remember-me').checked;

        if (AuthManager.login(password, remember)) {
            this.hideAuthScreen();
            this.init();
        } else {
            const attesa = AuthManager.secondiDiAttesa();
            document.getElementById('login-error').textContent = attesa > 0
                ? `⏳ Troppi tentativi: riprova tra ${attesa} secondi`
                : '❌ Password errata';
            document.getElementById('login-error').classList.remove('hidden');
        }
    },

    hideAuthScreen() {
        document.getElementById('auth-screen').style.display = 'none';
    },

    logout() {
        if (confirm('Sei sicuro di voler uscire?')) {
            AuthManager.logout();
        }
    },

    // ==========================================
    // PREVENZIONE DOPPIO CLICK
    // ==========================================

    // Previeni doppio click su qualsiasi operazione
    async withLoadingState(buttonElement, asyncFunction) {
        // Se già in elaborazione, blocca
        if (this.isProcessing) {
            console.warn("⚠️ Operazione già in corso, attendere...");
            return;
        }

        // Disabilita tutto
        this.isProcessing = true;
        const originalText = buttonElement?.textContent;

        if (buttonElement) {
            buttonElement.disabled = true;
            buttonElement.classList.add('opacity-50', 'cursor-not-allowed');
            buttonElement.textContent = buttonElement.dataset.loadingText || '⏳ Elaborazione...';
        }

        try {
            await asyncFunction();
        } catch (error) {
            console.error("❌ Errore:", error);
            Utils.showToast("❌ Errore durante l'operazione", "error");
            throw error;
        } finally {
            // Riabilita tutto
            this.isProcessing = false;

            if (buttonElement) {
                buttonElement.disabled = false;
                buttonElement.classList.remove('opacity-50', 'cursor-not-allowed');
                buttonElement.textContent = originalText;
            }
        }
    },

    // ==========================================
    // GESTIONE TAB/PAGINE
    // ==========================================

    switchTab(tabName) {
        console.log("📑 Switch tab:", tabName);

        this.currentTab = tabName;

        // Nascondi tutti i tab content
        document.querySelectorAll('.tab-content').forEach(content => {
            content.classList.add('hidden');
        });

        // Mostra il tab selezionato
        const selectedContent = document.getElementById(`${tabName}-content`);
        if (selectedContent) {
            selectedContent.classList.remove('hidden');
        }

        // Aggiorna stato bottoni tab
        document.querySelectorAll('.tab-btn').forEach(btn => {
            btn.classList.remove('active', 'border-blue-500', 'text-blue-600');
            btn.classList.add('border-transparent', 'text-gray-500');
        });

        const selectedBtn = document.querySelector(`[data-tab="${tabName}"]`);
        if (selectedBtn) {
            selectedBtn.classList.add('active', 'border-blue-500', 'text-blue-600');
            selectedBtn.classList.remove('border-transparent', 'text-gray-500');
        }

        // Carica contenuto del tab
        this.loadTabContent(tabName);

        // Intestazione: logo grande nella Home, barra bassa nelle altre schede
        const intestazione = document.getElementById('app-header');
        if (intestazione) intestazione.classList.toggle('home', tabName === 'dashboard');

        // Tasto Home blu: in tutte le schede tranne la Home
        this.updateFloatingButtons(tabName);

    },

    loadTabContent(tabName) {
        switch (tabName) {
            case 'dashboard':
                this.loadDashboard();
                break;
            case 'orders':
                // Mantiene i filtri scelti: l'elenco resta uguale dopo ogni aggiornamento
                this.loadOrders();
                break;
            case 'preparation':
                this.openPreparationItems.clear();

                const prepDate = document.getElementById('prep-date');
                if (prepDate && !prepDate.value) {
                    prepDate.value = Utils.today();
                }
                this.loadPreparation();
                break;
            case 'modifiche':
                const modDate = document.getElementById('mod-date-filter');
                if (modDate && !modDate.value) {
                    modDate.value = this.getTomorrowDate();
                }
                this.loadModifications();
                break;
            case 'customers':
                this.loadCustomers();
                break;
            case 'products':
                this.loadProducts();
                break;
            case 'fidelity':
                this.loadFidelity();
                break;
            case 'settings':
                this.loadSettings();
                break;
            case 'coupon':
                this.loadCoupons();
                break;
            case 'statistiche':
                this.loadDashboard();
                this.populateProductFilter();
                break;
        }
    },

    getTomorrowDate() {
        const tomorrow = new Date();
        tomorrow.setDate(tomorrow.getDate() + 1);
        return Utils.today(tomorrow);
    },

    // ==========================================
    // CARICAMENTO CONTENUTI TAB
    // ==========================================

    loadDashboard() {
        console.log("📊 Caricamento dashboard...");

        // ✅ Calcola stats direttamente (StatsModule non esiste!)
        const today = Utils.today();
        const allOrders = OrdersModule.getAllOrders() || [];

        const stats = {
            orders: {
                total: allOrders.length,
                todayOrders: allOrders.filter(o => o.deliveryDate === today).length,
                active: allOrders.filter(o => o.status !== 'delivered' && o.status !== 'cancelled').length,
                byStatus: {
                    pending: allOrders.filter(o => OrdersModule.fase(o) === 'prepare').length,
                    in_preparation: allOrders.filter(o => OrdersModule.fase(o) === 'assemble').length,
                    ready: allOrders.filter(o => o.status === 'ready').length,
                    delivered: allOrders.filter(o => o.status === 'delivered').length,
                    cancelled: allOrders.filter(o => o.status === 'cancelled').length
                }
            },
            customers: {
                total: CustomersModule?.customers?.length || 0
            },
            products: {
                active: ProductsModule?.products?.filter(p => p.active !== false).length || 0
            },
            revenue: {
                total: allOrders.reduce((sum, o) => sum + (o.totalAmount || 0), 0),
                today: allOrders.filter(o => o.deliveryDate === today).reduce((sum, o) => sum + (o.totalAmount || 0), 0)
            },
            fidelity: FidelityModule?.getFidelityStats() || { totalCustomers: 0, availableRewards: 0 },
            coupons: {
                activeCoupons: CouponsModule?.campaigns?.filter(c => c.active).length || 0
            }
        };

        console.log("📈 Stats calcolate:", stats);

        // Aggiorna cards statistiche
        this.updateStatsCards(stats);
        this.aggiornaOggi();
        this.aggiornaPremiHome();

        // Carica ordini recenti
        if (OrdersModule) {
            const recentOrders = OrdersModule.getAllOrders('recent').slice(0, 5);
            this.displayRecentOrders(recentOrders);
        }
    },

    // ==========================================
    // PREMI DA RITIRARE + CLIENTE AL BANCO (HOME)
    // ==========================================

    // Clienti che hanno almeno un premio da ritirare (chi aspetta da più tempo per primo)
    clientiConPremio() {
        const out = [];
        (FidelityModule.getAllFidelityCustomers() || []).forEach(f => {
            const premi = FidelityModule.getAvailableRewards(f.customerId);
            if (!premi.length) return;
            const customer = CustomersModule.getCustomerById(f.customerId);
            if (!customer) return;
            const piuVecchio = premi.map(r => r.earnedAt || '').filter(Boolean).sort()[0] || '';
            out.push({ customerId: f.customerId, nome: `${customer.firstName || ''} ${customer.lastName || ''}`.trim() || 'Cliente', n: premi.length, da: piuVecchio });
        });
        return out.sort((a, b) => (a.da || '9').localeCompare(b.da || '9'));
    },

    aggiornaPremiHome() {
        const elenco = this.clientiConPremio();
        const totale = elenco.length;

        // Pallini col numero (barra in basso e Azioni rapide)
        document.querySelectorAll('.badge-premi').forEach(b => {
            b.textContent = totale;
            b.classList.toggle('hidden', totale === 0);
        });

        // Scheda "Premi da ritirare" nella Home
        const box = document.getElementById('home-premi');
        if (box) {
            if (totale === 0) {
                box.classList.add('hidden');
                box.innerHTML = '';
            } else {
                const mostraTutti = !!this._premiHomeAperti;
                const visibili = mostraTutti ? elenco : elenco.slice(0, 3);
                const esc = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
                box.innerHTML = `
                    <div class="text-sm font-bold mb-1" style="color:#16a34a;">🎁 Premi da ritirare (${totale})</div>
                    ${visibili.map(c => `
                        <button onclick="app.showAvailableRewards('${c.customerId}')" class="w-full flex justify-between items-center py-3 border-b last:border-b-0 text-left">
                            <span class="font-medium text-gray-900">${esc(c.nome)}</span>
                            <span class="font-bold text-green-600">${c.n === 1 ? '1 premio' : c.n + ' premi'} ›</span>
                        </button>`).join('')}
                    ${totale > 3 ? `<button onclick="app.togglePremiHome()" class="w-full mt-2 py-2 rounded-lg text-sm font-bold" style="background:#fdf1de; color:#563522;">${mostraTutti ? 'Mostra meno' : `Mostra tutti (${totale})`}</button>` : ''}`;
                box.classList.remove('hidden');
            }
        }

        // Se c'è una ricerca aperta, la rinfresca
        if (document.getElementById('banco-cerca') && document.getElementById('banco-cerca').value.trim()) this.cercaClienteBanco();
    },

    togglePremiHome() {
        this._premiHomeAperti = !this._premiHomeAperti;
        this.aggiornaPremiHome();
    },

    // Ordini ancora aperti di un cliente, per la scheda "Cliente al banco"
    htmlOrdiniAttiviBanco(customerId) {
        const aperti = OrdersModule.getOrdersByCustomer(customerId)
            .filter(o => o.status !== 'delivered' && o.status !== 'cancelled')
            .sort((a, b) => String(a.deliveryDate || '9999').localeCompare(String(b.deliveryDate || '9999')) || String(a.deliveryTime || '').localeCompare(String(b.deliveryTime || '')));
        if (!aperti.length) return '';
        const oggi = Utils.today();
        const dom = new Date(); dom.setDate(dom.getDate() + 1);
        const domani = Utils.today(dom);
        const fasi = { prepare: ['Da preparare', '#dc2626'], assemble: ['Da assemblare', '#d97706'], ready: ['Pronto', '#16a34a'] };
        const blocchi = aperti.map(o => {
            const [etichetta, colore] = fasi[OrdersModule.fase(o)] || fasi.prepare;
            let quando = 'senza data';
            if (o.deliveryDate) {
                quando = o.deliveryDate === oggi ? 'oggi' : o.deliveryDate === domani ? 'domani'
                    : (o.deliveryDate < oggi ? 'data passata (' : '') + Utils.formatDateWithDay(o.deliveryDate) + (o.deliveryDate < oggi ? ')' : '');
            }
            const ora = o.deliveryTime ? ' ore ' + o.deliveryTime : (o.deliveryPeriod ? (o.deliveryPeriod === 'mattina' ? ' mattina' : ' pomeriggio') : '');
            const n = (o.items || []).length;
            return `<div style="${this._stileNota}">
                <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
                    <span>#${this._escProd(o.orderNumber || '')} · ${this._escProd(quando + ora)}</span>
                    <span style="background:${colore}; color:#fff; font-size:12px; border-radius:999px; padding:2px 10px; white-space:nowrap;">${etichetta}</span>
                </div>
                <div style="font-size:13px; font-weight:500;">${n} ${n === 1 ? 'prodotto' : 'prodotti'} · ${Utils.formatPrice(o.totalAmount || 0)}</div>
                ${(o.notes || '').trim() ? `<div style="font-size:13px; font-weight:500; margin-top:2px;">📝 ${this._escProd(o.notes.trim())}</div>` : ''}
                ${(o.items || []).filter(i => (i.note || '').trim()).map(i => `<div style="font-size:13px; font-weight:500; margin-top:2px;">📝 ${this._escProd(i.note.trim())}</div>`).join('')}
                <div style="display:grid; grid-template-columns:1fr 1fr; gap:6px; margin-top:8px;">
                    <button type="button" onclick="app.apriOrdineDalBanco('${o.id}')" style="background:#563522; color:#fff; border-radius:8px; font-size:14px;">Apri ordine</button>
                    <button type="button" onclick="app.consegnaDalBanco('${o.id}')" style="background:#16a34a; color:#fff; border-radius:8px; font-size:14px;">Consegnato</button>
                </div>
            </div>`;
        }).join('');
        return `<div style="margin-top:8px;"><span style="${this._stileEtichettaNota}">${aperti.length === 1 ? 'HA UN ORDINE ATTIVO' : 'HA ' + aperti.length + ' ORDINI ATTIVI'}</span>${blocchi}</div>`;
    },

    apriOrdineDalBanco(orderId) {
        this.viewOrderDetails(orderId);
    },

    consegnaDalBanco(orderId) {
        this.consegnaOrdine(orderId);
        if (document.getElementById('banco-cerca') && document.getElementById('banco-cerca').value.trim()) this.cercaClienteBanco();
    },

    // Ricerca rapida "Cliente al banco"
    cercaClienteBanco() {
        const campo = document.getElementById('banco-cerca');
        const out = document.getElementById('banco-risultati');
        if (!campo || !out) return;
        const q = campo.value.trim();
        const chiudi = document.getElementById('banco-chiudi');
        if (chiudi) chiudi.classList.toggle('hidden', campo.value.length === 0);
        if (q.length < 2) { out.innerHTML = ''; return; }

        const esc = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        const trovati = CustomersModule.getAllCustomers('name').filter(c => this.clienteCorrisponde(c, q)).slice(0, 5);
        if (!trovati.length) {
            out.innerHTML = '<p class="text-sm text-gray-500 py-2">Nessun cliente trovato.</p>';
            return;
        }

        out.innerHTML = trovati.map(c => {
            const f = FidelityModule.getFidelityCustomer(c.id);
            const nome = esc(`${c.firstName || ''} ${c.lastName || ''}`.trim());
            const tel = c.phone ? `<span class="text-xs text-gray-500">${esc(c.phone)}</span>` : '';
            if (!f) {
                return `<div class="border rounded-lg p-3 bg-gray-50">
                    <div class="font-bold text-gray-900">${nome}</div>${tel}
                    ${this.htmlOrdiniAttiviBanco(c.id)}
                    <p class="text-sm text-gray-600 mt-1">Non è ancora nella Fidelity.</p>
                    <button onclick="app.bancoAggiungiAFidelity('${c.id}')" class="w-full mt-2 bg-purple-600 text-white py-2 rounded-lg font-bold">➕ Aggiungi alla Fidelity</button>
                </div>`;
            }
            const premi = FidelityModule.getAvailableRewards(c.id).length;
            const prog = FidelityModule.getProgressToNextReward(c.id);
            return `<div class="rounded-lg p-3" style="border:2px solid ${premi ? '#22c55e' : '#e5e7eb'}; background:${premi ? '#f0fdf4' : '#fff'};">
                <div class="flex justify-between items-start">
                    <div><div class="font-bold text-gray-900">${nome}</div>${tel}</div>
                    <div class="text-right"><div class="font-bold text-purple-600">${prog.current}/${prog.needed} ⭐</div></div>
                </div>
                ${this.htmlOrdiniAttiviBanco(c.id)}
                ${premi ? `<p class="font-bold text-green-700 mt-1">🎁 Ha ${premi === 1 ? '1 premio' : premi + ' premi'} da ritirare!</p>
                <button onclick="app.showAvailableRewards('${c.id}')" class="w-full mt-2 bg-green-600 text-white font-bold text-lg py-3 rounded-lg">🎁 Riscuoti premio${premi > 1 ? ` (${premi})` : ''}</button>` : ''}
                <div class="grid grid-cols-4 gap-2 mt-2">
                    <button onclick="app.bancoAggiungiBollini('${c.id}', 1)" class="bg-purple-600 text-white py-2 rounded-lg font-bold">+1</button>
                    <button onclick="app.bancoAggiungiBollini('${c.id}', 2)" class="bg-purple-600 text-white py-2 rounded-lg font-bold">+2</button>
                    <button onclick="app.bancoAggiungiBollini('${c.id}', 3)" class="bg-purple-600 text-white py-2 rounded-lg font-bold">+3</button>
                    <button onclick="app.bancoBolliniN('${c.id}')" class="bg-purple-800 text-white py-2 rounded-lg font-bold">+N</button>
                </div>
            </div>`;
        }).join('');
    },

    // ✕ accanto alla ricerca: svuota il campo e chiude la scheda del cliente
    chiudiBanco() {
        const campo = document.getElementById('banco-cerca');
        const out = document.getElementById('banco-risultati');
        const vecchia = document.getElementById('banco-bollini-overlay');
        if (vecchia) vecchia.remove();
        if (campo) campo.value = '';
        if (out) out.innerHTML = '';
        const chiudi = document.getElementById('banco-chiudi');
        if (chiudi) chiudi.classList.add('hidden');
    },

    // "+N": per quando servono più di 3 bollini (si può scrivere anche la spesa in euro)
    bancoBolliniN(customerId) {
        const vecchia = document.getElementById('banco-bollini-overlay');
        if (vecchia) vecchia.remove();
        const customer = CustomersModule.getCustomerById(customerId);
        const nome = customer ? `${customer.firstName || ''} ${customer.lastName || ''}`.trim() : 'cliente';
        const esc = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        const div = document.createElement('div');
        div.id = 'banco-bollini-overlay';
        div.innerHTML = `
        <div class="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4" onclick="document.getElementById('banco-bollini-overlay').remove()">
            <div class="rounded-lg p-5 max-w-sm w-full" style="background:#f9dcb1;" onclick="event.stopPropagation()">
                <h3 class="font-bold text-lg mb-3" style="color:#563522;">⭐ Bollini per ${esc(nome)}</h3>
                <label class="block text-sm font-bold mb-1" style="color:#563522;">Quanti bollini?</label>
                <input type="number" id="banco-bollini-n" min="1" max="50" inputmode="numeric" placeholder="Es. 4"
                    class="w-full px-4 py-3 border-2 border-gray-300 rounded-lg text-xl bg-white focus:outline-none">
                <label class="block text-sm font-bold mt-3 mb-1" style="color:#563522;">Oppure scrivi la spesa in euro</label>
                <input type="number" id="banco-bollini-euro" min="0" step="0.01" inputmode="decimal" placeholder="Es. 85"
                    oninput="app.bancoBolliniDaEuro()"
                    class="w-full px-4 py-3 border-2 border-gray-300 rounded-lg text-xl bg-white focus:outline-none">
                <p id="banco-bollini-info" class="text-sm mt-2" style="color:#563522;">1 bollino ogni 20 euro.</p>
                <div class="grid grid-cols-2 gap-2 mt-4">
                    <button type="button" onclick="document.getElementById('banco-bollini-overlay').remove()" class="py-3 rounded-lg font-bold bg-white" style="color:#563522;">Annulla</button>
                    <button type="button" onclick="app.bancoConfermaBolliniN('${customerId}')" class="py-3 rounded-lg font-bold text-white" style="background:#7e22ce;">Aggiungi</button>
                </div>
            </div>
        </div>`;
        document.body.appendChild(div);
        setTimeout(() => { const i = document.getElementById('banco-bollini-n'); if (i) i.focus(); }, 50);
    },

    bancoBolliniDaEuro() {
        const euro = parseFloat(document.getElementById('banco-bollini-euro').value);
        const campo = document.getElementById('banco-bollini-n');
        const info = document.getElementById('banco-bollini-info');
        if (!euro || euro < 0) { if (info) info.textContent = '1 bollino ogni 20 euro.'; return; }
        const n = Math.floor(euro / 20);
        campo.value = n > 0 ? n : '';
        if (info) info.textContent = n > 0 ? `${euro} euro = ${n} ${n === 1 ? 'bollino' : 'bollini'} (1 ogni 20 euro).` : 'Sotto i 20 euro non c\'è nessun bollino.';
    },

    // Sopra i 10 bollini scritti a mano chiede "Sicuro?" (di solito è un errore di battitura)
    chiediConfermaMoltiBollini(customerId, n, azioneSi) {
        const vecchia = document.getElementById('molti-bollini-overlay');
        if (vecchia) vecchia.remove();
        const customer = CustomersModule.getCustomerById(customerId);
        const nome = customer ? `${customer.firstName || ''} ${customer.lastName || ''}`.trim() : 'il cliente';
        const esc = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        const div = document.createElement('div');
        div.id = 'molti-bollini-overlay';
        div.innerHTML = `
        <div class="fixed inset-0 bg-black bg-opacity-60 flex items-center justify-center p-4" style="z-index:60;">
            <div class="rounded-lg p-5 max-w-sm w-full" style="background:#f9dcb1;">
                <h3 class="font-bold text-lg mb-2" style="color:#563522;">⚠️ Sicuro di aver scritto il numero corretto?</h3>
                <p class="mb-4" style="color:#563522;">Stai per aggiungere <b>${n} bollini</b> a ${esc(nome)}. Sono tanti: corrispondono a circa ${n * 20} euro di spesa.</p>
                <div class="grid grid-cols-2 gap-2">
                    <button type="button" onclick="document.getElementById('molti-bollini-overlay').remove()" class="py-3 rounded-lg font-bold bg-white" style="color:#563522;">Correggi</button>
                    <button type="button" onclick="${azioneSi}" class="py-3 rounded-lg font-bold text-white" style="background:#7e22ce;">Sì, aggiungi ${n}</button>
                </div>
            </div>
        </div>`;
        document.body.appendChild(div);
    },

    bancoConfermaBolliniN(customerId, confermato = false) {
        const n = parseInt(document.getElementById('banco-bollini-n').value, 10);
        if (!n || n < 1) { Utils.showToast("Scrivi quanti bollini", "error"); return; }
        if (n > 50) { Utils.showToast("Sono troppi: controlla il numero", "error"); return; }
        if (n > 10 && confermato !== true) {
            this.chiediConfermaMoltiBollini(customerId, n, `app.bancoConfermaBolliniN('${customerId}', true)`);
            return;
        }
        const conf = document.getElementById('molti-bollini-overlay');
        if (conf) conf.remove();
        const finestra = document.getElementById('banco-bollini-overlay');
        if (finestra) finestra.remove();
        this.bancoAggiungiBollini(customerId, n);
    },

    bancoAggiungiBollini(customerId, n) {
        FidelityModule.addStamps(customerId, n);
        this.cercaClienteBanco();
        this.aggiornaPremiHome();
    },

    bancoAggiungiAFidelity(customerId) {
        FidelityModule.addCustomerToFidelity(customerId);
        this.cercaClienteBanco();
        this.aggiornaPremiHome();
    },

    // ==========================================
    // BLOCCO "OGGI" DELLA HOME
    // ==========================================

    aggiornaOggi() {
        this.mostraStatoCopia();
        // Data e ora in alto nella Home (l'ora si aggiorna da sola)
        const scriviOra = () => {
            const adesso = new Date();
            const giorno = adesso.toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' });
            const ora = adesso.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
            this.updateElement('home-data', giorno.charAt(0).toUpperCase() + giorno.slice(1) + ' · ' + ora);
        };
        scriviOra();
        if (!this._orologioHome) this._orologioHome = setInterval(scriviOra, 30000);
        this.aggiornaPremiHome();

        const oggi = Utils.today();
        const dom = new Date(); dom.setDate(dom.getDate() + 1);
        const domani = Utils.today(dom);
        const lista = OrdersModule.lista();
        const aperto = o => o.status !== 'delivered' && o.status !== 'cancelled';

        const inRitardo = lista.filter(o => aperto(o) && o.deliveryDate && o.deliveryDate < oggi);
        const oggiAperti = lista.filter(o => aperto(o) && o.deliveryDate === oggi);
        const daPreparare = oggiAperti.filter(o => OrdersModule.fase(o) === 'prepare').length;
        const daAssemblare = oggiAperti.filter(o => OrdersModule.fase(o) === 'assemble').length;
        const pronti = oggiAperti.filter(o => o.status === 'ready').length;

        this.updateElement('oggi-da-consegnare', oggiAperti.length);
        this.updateElement('oggi-dettaglio', oggiAperti.length ? `${daPreparare} da preparare · ${daAssemblare} da assemblare · ${pronti} pronti` : 'Niente da consegnare');
        this.updateElement('domani-n', lista.filter(o => aperto(o) && o.deliveryDate === domani).length);
        this.updateElement('oggi-consegnati', lista.filter(o => o.status === 'delivered' && o.deliveryDate === oggi).length);

        const box = document.getElementById('oggi-ritardo');
        if (box) {
            box.textContent = inRitardo.length
                ? `⚠️ ${inRitardo.length} ${inRitardo.length === 1 ? 'ordine' : 'ordini'} di giorni passati non ancora consegnat${inRitardo.length === 1 ? 'o' : 'i'} — tocca per vederli`
                : '';
            box.classList.toggle('hidden', !inRitardo.length);
        }
    },

    // Dalla Home apre gli ordini già filtrati
    vaiAgliOrdini(dove) {
        const oggi = Utils.today();
        const d = new Date();
        d.setDate(d.getDate() + 1);
        const domani = Utils.today(d);
        d.setDate(d.getDate() - 2);
        const ieri = Utils.today(d);

        this.switchTab('orders');

        let stato = 'active', da = '', a = '';
        if (dove === 'today') { da = a = oggi; }
        else if (dove === 'tomorrow') { da = a = domani; }
        else if (dove === 'delivered-today') { stato = 'delivered'; da = a = oggi; }
        else if (dove === 'late') { a = ieri; }

        document.getElementById('order-customer-filter').value = '';
        document.getElementById('order-date-from').value = da;
        document.getElementById('order-date-to').value = a;
        this.currentOrderFilter = stato;
        this.applyOrderFilters();
    },

    // ==========================================
    // STATO DELLA SINCRONIZZAZIONE (in alto)
    // ==========================================

    mostraStatoSync(stato, avviso = false) {
        const testo = document.getElementById('sync-stato');
        if (!testo) return;
        const ora = new Date().toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
        // Messaggi mostrati nella barra rossa (solo quando c'è un problema)
        const problemi = {
            errore: ['⚠️ NON SINCRONIZZATO: i dati sono solo su questo dispositivo', false],
            offline: ['⚠️ SENZA INTERNET: i dati non vengono sincronizzati', false],
            locale: ['📴 Dati solo su questo dispositivo (Dropbox non collegato)', true]
        };
        const pallino = document.getElementById('sync-pallino');
        const bottone = document.getElementById('sync-btn');
        const barra = document.getElementById('sync-avviso');

        if (problemi[stato]) {
            testo.textContent = problemi[stato][0];
            if (barra) { barra.classList.remove('hidden'); barra.classList.toggle('arancio', problemi[stato][1]); }
            if (pallino) pallino.className = 'problema';
            if (bottone) { bottone.classList.add('problema'); bottone.title = 'Non sincronizzato: tocca per riprovare'; }
        } else {
            if (barra) barra.classList.add('hidden');
            if (bottone) { bottone.classList.remove('problema'); bottone.title = stato === 'ok' ? `Sincronizzato alle ${ora}` : 'Sincronizzo...'; }
            if (pallino) pallino.className = stato === 'ok' ? '' : 'lavoro';
            testo.textContent = stato === 'ok' ? `✅ Sincronizzato ${ora}` : '⏳ Sincronizzo...';
        }
        if (avviso && stato === 'errore') {
            Utils.showToast("⚠️ Salvataggio su Dropbox non riuscito: i dati sono solo su questo dispositivo. Riprova tra poco.", "error");
        }
    },

    avviaIndicatoreSync() {
        this.mostraStatoSync(Storage.dropboxClient ? 'ok' : 'locale');
        if (this._syncListeners) return;
        this._syncListeners = true;
        window.addEventListener('offline', () => Storage.statoSync('offline'));
        window.addEventListener('online', () => {
            Storage.statoSync('lavoro');
            if (Storage.aggiornamentoAutomatico) Storage.aggiornamentoAutomatico();
        });
    },

    // Scorciatoie per la data del nuovo ordine (sempre 6, in 2 righe da 3)
    rendiScorciatoieData() {
        const box = document.getElementById('order-date-chips');
        if (!box) return;
        const nomi = ['Domenica', 'Lunedì', 'Martedì', 'Mercoledì', 'Giovedì', 'Venerdì', 'Sabato'];
        const giorno = n => { const x = new Date(); x.setDate(x.getDate() + n); return x; };
        const oggi = new Date().getDay();
        const scelti = new Set([0, 1, 2]);
        scelti.add(((6 - oggi + 7) % 7) || 7);
        scelti.add(((0 - oggi + 7) % 7) || 7);
        for (let n = 3; scelti.size < 6; n++) scelti.add(n);
        const etichetta = (n, d) => n === 0 ? 'Oggi' : n === 1 ? 'Domani' : n === 2 ? 'Dopodomani' : nomi[d.getDay()];

        box.innerHTML = [...scelti].sort((a, b) => a - b).slice(0, 6).map(n => {
            const data = giorno(n);
            const iso = Utils.today(data);
            const breve = `${String(data.getDate()).padStart(2, '0')}/${String(data.getMonth() + 1).padStart(2, '0')}`;
            return `<button type="button" onclick="document.getElementById('order-delivery-date').value='${iso}'"
                class="px-1 py-2 rounded-lg bg-green-100 text-green-800 text-sm font-bold hover:bg-green-200 text-center leading-tight">${etichetta(n, data)}<br><span class="font-normal text-xs">${breve}</span></button>`;
        }).join('');
    },

    // Mattina / Pomeriggio quando non si sa l'ora esatta (si può togliere ricliccando)
    scegliFascia(fascia) {
        const campo = document.getElementById('order-delivery-period');
        if (!campo) return;
        const nuova = campo.value === fascia ? '' : fascia;
        campo.value = nuova;
        if (nuova) {
            const ora = document.getElementById('order-delivery-time');
            if (ora) ora.value = '';
        }
        this.mostraFascia();
    },

    mostraFascia() {
        const v = (document.getElementById('order-delivery-period') || {}).value || '';
        ['mattina', 'pomeriggio'].forEach(f => {
            const b = document.getElementById('periodo-' + f);
            if (!b) return;
            b.className = 'px-3 py-3 rounded-lg border-2 text-sm font-bold ' +
                (v === f ? 'border-green-600 bg-green-200 text-green-900' : 'border-gray-300 bg-white');
        });
    },

    // Testo da mostrare: ora esatta oppure mattina/pomeriggio
    testoOra(o) {
        if (!o) return '';
        if (o.deliveryTime) return o.deliveryTime;
        return o.deliveryPeriod === 'mattina' ? 'mattina' : o.deliveryPeriod === 'pomeriggio' ? 'pomeriggio' : '';
    },

    updateStatsCards(stats) {
        // Ordini
        if (stats.orders) {
            this.updateElement('stat-orders', stats.orders.total);
            this.updateElement('stat-active-orders', stats.orders.active);

            // ✅ USA GLI ID CORRETTI DELL'HTML
            this.updateElement('orders-stat-today', stats.orders.todayOrders || 0);
            this.updateElement('orders-stat-pending', stats.orders.byStatus?.pending || 0);
            this.updateElement('orders-stat-preparation', stats.orders.byStatus?.in_preparation || 0);
            this.updateElement('orders-stat-ready', stats.orders.byStatus?.ready || 0);

            // Altri elementi con percentuali (se esistono nell'HTML)
            const total = stats.orders.total || 1;
            this.updateElement('stat-pending-percent', `(${((stats.orders.byStatus?.pending || 0) / total * 100).toFixed(0)}%)`);
            this.updateElement('stat-preparation-percent', `(${((stats.orders.byStatus?.in_preparation || 0) / total * 100).toFixed(0)}%)`);
            this.updateElement('stat-ready-percent', `(${((stats.orders.byStatus?.ready || 0) / total * 100).toFixed(0)}%)`);
            this.updateElement('stat-delivered-percent', `(${((stats.orders.byStatus?.delivered || 0) / total * 100).toFixed(0)}%)`);
        }

        // Clienti
        if (stats.customers) {
            this.updateElement('stat-customers', stats.customers.total);
        }

        // Prodotti
        if (stats.products) {
            this.updateElement('stat-active-products', stats.products.active);
        }

        // Fatturato
        if (stats.revenue) {
            this.updateElement('stat-revenue', Utils.formatPrice(stats.revenue.total));
            this.updateElement('stat-today-revenue', Utils.formatPrice(stats.revenue.today));
        }

        // Fidelity
        if (stats.fidelity) {
            this.updateElement('stat-fidelity-customers', stats.fidelity.totalCustomers);
            this.updateElement('stat-available-rewards', stats.fidelity.availableRewards);
        }

        // Coupon
        if (stats.coupons) {
            this.updateElement('stat-active-coupons', stats.coupons.activeCoupons);
        }

        // Top clienti
        this.updateTopCustomers();
    },

    updateTopCustomers() {
        const customers = CustomersModule.getAllCustomers()
            .sort((a, b) => (b.totalSpent || 0) - (a.totalSpent || 0))
            .slice(0, 5);

        const container = document.getElementById('top-customers-list');
        if (!container) return;

        if (customers.length === 0) {
            container.innerHTML = '<p class="text-center text-gray-500 py-4">Nessun ordine ancora</p>';
            return;
        }

        container.innerHTML = customers.map((c, i) => `
        <div class="flex items-center justify-between py-3 border-b last:border-b-0">
            <div class="flex items-center gap-3">
                <span class="text-2xl font-bold text-gray-300">${i + 1}</span>
                <div>
                    <p class="font-bold">${c.firstName} ${c.lastName}</p>
                    <p class="text-sm text-gray-600">${c.totalOrders || 0} ordini</p>
                </div>
            </div>
            <div class="text-right">
                <p class="font-bold text-green-600">${Utils.formatPrice(c.totalSpent || 0)}</p>
            </div>
        </div>
    `).join('');
    },

    displayRecentOrders(orders) {
        const container = document.getElementById('recent-orders-list');
        if (!container) return;

        if (orders.length === 0) {
            container.innerHTML = '<p class="text-gray-500 text-center py-4">Nessun ordine recente</p>';
            return;
        }

        container.innerHTML = orders.map(order => {
            const customer = CustomersModule ?
                CustomersModule.getCustomerById(order.customerId) : null;

            const customerName = customer ?
                `${customer.firstName} ${customer.lastName}` :
                'Cliente sconosciuto';

            return `
                <div class="border-b pb-3 mb-3 last:border-b-0" onclick="app.viewOrderDetails('${order.id}')">
                    <div class="flex justify-between items-start">
                        <div>
                            <p class="font-semibold">${customerName}</p>
                            <p class="text-sm text-gray-600">${order.items.length} prodotti</p>
                        </div>
                        <div class="text-right">
                            <p class="font-bold text-blue-600">${Utils.formatPrice(order.totalAmount)}</p>
                            <p class="text-xs text-gray-500">${Utils.formatDate(order.createdAt)}</p>
                        </div>
                    </div>
                </div>
            `;
        }).join('');
    },

    loadOrders() {
        this.populateProductFilter();
        this.updateOrdersStats();
        this.applyOrderFilters();
    },

    updateOrdersStats() {
        const orders = OrdersModule.getAllOrders('delivery_with_order_number');
        const today = this.dataLocale();

        // Stats header
        const todayOrders = orders.filter(o => o.deliveryDate === today).length;
        const pending = orders.filter(o => OrdersModule.fase(o) === 'prepare').length;
        const preparation = orders.filter(o => OrdersModule.fase(o) === 'assemble').length;
        const ready = orders.filter(o => o.status === 'ready').length;
        const delivered = orders.filter(o => o.status === 'delivered').length;
        const active = orders.filter(o => o.status !== 'delivered').length;

        this.updateElement('orders-stat-today', todayOrders);
        this.updateElement('orders-stat-pending', pending);
        this.updateElement('orders-stat-preparation', preparation);
        this.updateElement('orders-stat-ready', ready);

        // Contatori bottoni filtro
        this.updateElement('count-active', active);
        this.updateElement('count-all', orders.length);
        this.updateElement('count-pending', pending);
        this.updateElement('count-in_preparation', preparation);
        this.updateElement('count-ready', ready);
        this.updateElement('count-delivered', delivered);
    },

    async addAllCustomersToFidelity() {
        const customers = CustomersModule.getAllCustomers();
        let added = 0;

        for (const customer of customers) {
            const existing = FidelityModule.getFidelityCustomer(customer.id);
            if (!existing) {
                FidelityModule.addCustomerToFidelity(customer.id);
                added++;
            }
        }

        Utils.showToast(`✅ ${added} clienti aggiunti a Fidelity!`, "success");
        this.loadFidelity();
    },

    async removeDuplicateCustomers() {
        const customers = CustomersModule.getAllCustomers();
        const seen = new Map(); // phone -> customer
        const duplicates = [];

        customers.forEach(c => {
            const phone = (c.phone || '').replace(/\s+/g, '');

            if (phone && seen.has(phone)) {
                // Duplicato trovato
                duplicates.push({
                    keep: seen.get(phone),
                    duplicate: c
                });
            } else if (phone) {
                seen.set(phone, c);
            }
        });

        if (duplicates.length === 0) {
            Utils.showToast("✅ Nessun duplicato trovato!", "success");
            return;
        }

        const message = `Trovati ${duplicates.length} duplicati:\n\n` +
            duplicates.map(d => `- ${d.duplicate.firstName} ${d.duplicate.lastName} (${d.duplicate.phone})`).join('\n') +
            `\n\nVuoi eliminare i duplicati? (Verrà tenuto il primo)`;

        if (!confirm(message)) return;

        // Elimina duplicati
        duplicates.forEach(d => {
            CustomersModule.deleteCustomer(d.duplicate.id);
        });

        Utils.showToast(`✅ Eliminati ${duplicates.length} duplicati!`, "success");
        this.loadCustomers();
    },

    // Azioni pericolose: chiede la stessa password usata per entrare nel gestionale
    richiediPassword(azione) {
        const inserita = prompt(`🔒 Azione protetta: ${azione}\n\nPer continuare scrivi la password del gestionale:`);
        if (inserita === null) return false; // ha premuto Annulla

        if (!AuthManager.password || inserita !== AuthManager.password) {
            Utils.showToast("❌ Password errata: non è stato cambiato nulla", "error");
            return false;
        }
        return true;
    },

    async resetCompleto() {
        if (!this.richiediPassword('CANCELLARE TUTTI I DATI (reset completo)')) return;
        await TestData.reset();
    },

    async resetAllFidelity() {
        if (!this.richiediPassword('azzerare i dati Fidelity')) return;

        const confirm1 = confirm("⚠️ Vuoi azzerare TUTTI i dati Fidelity?\n\nQuesta azione è irreversibile!");
        if (!confirm1) return;

        await FidelityModule.removeAll();

        this.loadFidelity();
        Utils.showToast("✅ Dati Fidelity azzerati", "success");
    },

    displayFidelityCustomers(fidelityList) {
        const container = document.getElementById('fidelity-customers-list');
        if (!container) return;

        if (fidelityList.length === 0) {
            container.innerHTML = '<p class="text-center text-gray-500 py-8">Nessun cliente fidelity</p>';
            return;
        }

        // Prima i clienti con un premio da dare
        fidelityList = fidelityList.slice().sort((x, y) =>
            (FidelityModule.getAvailableRewards(y.customerId).length > 0) - (FidelityModule.getAvailableRewards(x.customerId).length > 0));

        container.innerHTML = fidelityList.map(f => {
            const customer = CustomersModule.getCustomerById(f.customerId);
            if (!customer) return '';

            const progress = FidelityModule.getProgressToNextReward(f.customerId);
            const available = FidelityModule.getAvailableRewards(f.customerId).length;
            const redeemed = FidelityModule.getRedeemedRewards(f.customerId).length;

            return `
            <div class="bg-white rounded-lg shadow-lg p-4" style="${available > 0 ? 'border:3px solid #22c55e;' : ''}">
                <div class="flex justify-between items-start mb-3">
                    <div>
                        <h3 class="text-lg font-bold">${customer.firstName} ${customer.lastName}</h3>
                        <p class="text-sm text-gray-600">${customer.phone || ''}</p>
                    </div>
                    <div class="text-right">
                        <span class="text-2xl font-bold text-purple-600">${f.stamps} ⭐</span>
                    </div>
                </div>
                ${available > 0 ? `<button onclick="app.showAvailableRewards('${f.customerId}')" class="w-full bg-green-600 text-white font-bold text-lg py-3 rounded-lg mb-3 hover:bg-green-700">🎁 Riscuoti premio${available > 1 ? ` (${available})` : ''}</button>` : ''}
                
                <div class="mb-3">
                    <p class="text-xs text-gray-600 mb-1">Prossimo premio: ${progress.current}/${progress.needed} bollini</p>
                    <div class="w-full bg-gray-200 rounded-full h-2">
                        <div class="bg-purple-600 h-2 rounded-full" style="width: ${progress.percentage}%"></div>
                    </div>
                </div>
                
                <div class="grid grid-cols-3 gap-2 text-xs mb-3">
                    <div class="bg-green-50 p-2 rounded text-center cursor-pointer" onclick="app.showAvailableRewards('${f.customerId}')">
                        <p class="font-bold text-green-600">${available}</p>
                        <p class="text-gray-600">Premi disponibili</p>
                    </div>
                    <div class="bg-gray-50 p-2 rounded text-center">
                        <p class="font-bold">${redeemed}</p>
                        <p class="text-gray-600">Premi riscattati</p>
                    </div>
                    <div class="bg-blue-50 p-2 rounded text-center cursor-pointer hover:bg-blue-100" onclick="app.openCustomerCoupons('${f.customerId}')">
                        <p class="font-bold text-blue-600">${customer.coupons?.filter(c => !c.used).length || 0}</p>
                        <p class="text-gray-600">Coupon attivi</p>
                    </div>
                </div>
                
                <div class="flex gap-2">
                    <button onclick="app.openFidelityDetail('${f.customerId}')" class="flex-1 bg-purple-600 text-white py-2 rounded text-sm font-medium">⭐ Aggiungi Bollini</button>
                    <button onclick="app.deleteFidelityCustomer('${f.customerId}')" aria-label="Elimina cliente dalla Fidelity" class="bg-gray-100 text-red-600 px-4 py-2 rounded text-sm font-medium">🗑️</button>
                </div>
            </div>
        `;
        }).join('');
    },

    openFidelityDetail(customerId) {
        this.currentFidelityCustomer = customerId;
        const customer = CustomersModule.getCustomerById(customerId);
        const fidelity = FidelityModule.getFidelityCustomer(customerId);

        if (!customer || !fidelity) return;

        document.getElementById('fidelity-customer-name').textContent = `${customer.firstName} ${customer.lastName}`;
        document.getElementById('fidelity-customer-phone').textContent = customer.phone || '';
        document.getElementById('fidelity-detail-stamps').textContent = fidelity.totalStamps;

        const available = FidelityModule.getAvailableRewards(customerId);
        const redeemed = FidelityModule.getRedeemedRewards(customerId);

        document.getElementById('fidelity-detail-available').textContent = available.length;
        document.getElementById('fidelity-detail-redeemed').textContent = redeemed.length;

        const progress = FidelityModule.getProgressToNextReward(customerId);
        document.getElementById('fidelity-detail-progress').textContent = `${progress.current}/${progress.needed}`;
        document.getElementById('fidelity-detail-bar').style.width = `${progress.percentage}%`;
        document.getElementById('fidelity-detail-missing').textContent = `Mancano ${progress.needed - progress.current} bollini al prossimo premio`;

        // Coupon attivi
        const coupons = customer.coupons?.filter(c => !c.used) || [];
        const couponsHtml = coupons.length > 0 ? `
        <div class="bg-pink-50 border border-pink-200 rounded p-3">
            <h4 class="font-bold mb-2">🎫 Coupon Attivi (${coupons.length})</h4>
            ${coupons.map(c => `<p class="text-sm">• ${c.campaignName}</p>`).join('')}
        </div>
        ` : '';

        document.getElementById('fidelity-detail-coupons').innerHTML = couponsHtml;

        const boxRiscuoti = document.getElementById('fidelity-detail-riscuoti');
        if (boxRiscuoti) {
            boxRiscuoti.innerHTML = available.length > 0
                ? `<button onclick="app.showAvailableRewards('${customerId}')" class="w-full bg-green-600 text-white font-bold text-lg py-3 rounded-lg hover:bg-green-700">🎁 Riscuoti premio${available.length > 1 ? ` (${available.length})` : ''}</button>`
                : '';
        }

        this.openModal('fidelity-detail-modal');
    },

    openCustomerCoupons(customerId) {
        this.currentCouponCustomer = customerId;
        const customer = CustomersModule.getCustomerById(customerId);

        if (!customer) return;

        this.openModal('customer-coupons-modal');

        // Mostra info cliente
        document.getElementById('coupon-customer-name').textContent = `${customer.firstName} ${customer.lastName}`;
        document.getElementById('coupon-customer-phone').textContent = customer.phone || '';

        // Mostra coupon
        this.displayCustomerCoupons(customer);
    },

    displayCustomerCoupons(customer) {
        const container = document.getElementById('customer-coupons-list');
        const noMessage = document.getElementById('no-coupons-message');

        if (!container) return;

        const coupons = (customer.coupons || []).filter(c => !c.used);

        if (coupons.length === 0) {
            container.innerHTML = '';
            if (noMessage) noMessage.style.display = 'block';
            return;
        }

        if (noMessage) noMessage.style.display = 'none';

        container.innerHTML = coupons.map(coupon => {
            const isExpired = coupon.expiryDate && new Date(coupon.expiryDate) < new Date();

            return `
        <div class="border-2 ${isExpired ? 'border-gray-300 bg-gray-50' : 'border-blue-200 bg-blue-50'} rounded-lg p-4">
            <div class="flex justify-between items-start mb-2">
                <div class="flex-1">
                    <h4 class="font-bold text-lg ${isExpired ? 'text-gray-500' : 'text-blue-700'}">${coupon.campaignName || 'Coupon'}</h4>
                    <p class="text-sm text-gray-600">${coupon.description || ''}</p>
                    ${isExpired ? '<p class="text-xs text-red-600 font-bold mt-1">⚠️ SCADUTO</p>' : ''}
                </div>
            </div>
            
            <div class="grid grid-cols-2 gap-2 text-sm mb-3">
                <div>
                    <p class="text-gray-500">Codice:</p>
                    <p class="font-mono font-bold text-blue-600">${coupon.code}</p>
                </div>
                <div>
                    <p class="text-gray-500">Scadenza:</p>
                    <p class="font-bold">${Utils.formatDate(coupon.expiryDate)}</p>
                </div>
            </div>
            
            ${!isExpired ? `
            <button onclick="app.sendCouponWhatsApp('${customer.id}', '${coupon.id}')" 
                    class="w-full bg-blue-600 text-white py-2 rounded-lg hover:bg-blue-700 font-bold">
                💬 Invia su WhatsApp
            </button>
            ` : ''}
        </div>
        `;
        }).join('');
    },

    sendCouponWhatsApp(customerId, couponId) {
        const customer = CustomersModule.getCustomerById(customerId);
        if (!customer) return;

        const coupon = customer.coupons.find(c => c.id === couponId);
        if (!coupon) {
            Utils.showToast('Coupon non trovato', 'error');
            return;
        }

        WhatsAppModule.sendCouponMessage(customer, coupon);
    },

    // ---- Annulla bollini aggiunti per errore ----
    mostraAnnullaBollini(customerId, historyId, n) {
        const vecchia = document.getElementById('annulla-bollini-barra');
        if (vecchia) vecchia.remove();
        clearTimeout(this._timerAnnullaBollini);
        const nome = (() => { const c = CustomersModule.getCustomerById(customerId); return c ? `${c.firstName || ''} ${c.lastName || ''}`.trim() : ''; })();
        const barra = document.createElement('div');
        barra.id = 'annulla-bollini-barra';
        barra.style.cssText = 'position:fixed; left:12px; right:12px; top:12px; z-index:100001; background:#563522; color:#fff; border-radius:12px; padding:10px 12px; display:flex; align-items:center; gap:10px; box-shadow:0 6px 20px rgba(0,0,0,.35);';
        barra.innerHTML = `<span style="flex:1; font-size:15px; font-weight:700;">+${n} ${n === 1 ? 'bollino' : 'bollini'}${nome ? ' a ' + this._escProd(nome) : ''}</span>
            <button type="button" id="annulla-bollini-btn" style="background:#fff3c4; color:#5c3b00; border-radius:8px; padding:8px 14px; font-weight:700; min-height:44px;">↩️ Annulla</button>`;
        document.body.appendChild(barra);
        document.getElementById('annulla-bollini-btn').onclick = () => this.annullaAggiuntaBollini(customerId, historyId, true);
        this._timerAnnullaBollini = setTimeout(() => { const b = document.getElementById('annulla-bollini-barra'); if (b) b.remove(); }, 12000);
    },

    annullaAggiuntaBollini(customerId, historyId, daBarra) {
        const v = FidelityModule.verificaAnnullaAggiunta(customerId, historyId);
        if (!v.ok) { Utils.showToast('⚠️ ' + v.motivo, 'warning'); return; }
        if (!daBarra) {
            const avviso = v.togliePremio ? `\n\nQuesta aggiunta aveva sbloccato ${v.togliePremio === 1 ? 'un premio' : v.togliePremio + ' premi'}: verrà tolto anche quello.` : '';
            if (!confirm('Annullare questa aggiunta di bollini?' + avviso)) return;
        }
        const r = FidelityModule.annullaAggiunta(customerId, historyId);
        if (!r.ok) { Utils.showToast('⚠️ ' + r.motivo, 'warning'); return; }

        clearTimeout(this._timerAnnullaBollini);
        const barra = document.getElementById('annulla-bollini-barra');
        if (barra) barra.remove();
        // Se è aperto l'avviso WhatsApp per questi bollini, non serve più
        const wa = document.getElementById('wa-invio-overlay');
        if (wa) wa.remove();
        if (window.WhatsAppModule && Array.isArray(WhatsAppModule.codaInvii)) WhatsAppModule.codaInvii.length = 0;

        Utils.showToast('↩️ Aggiunta annullata', 'success');
        if (this.currentFidelityCustomer === customerId) this.openFidelityDetail(customerId);
        if (document.getElementById('banco-cerca') && document.getElementById('banco-cerca').value.trim()) this.cercaClienteBanco();
        this.aggiornaPremiHome();
        this.loadFidelity();
        const h = document.getElementById('fidelity-detail-history');
        if (h && !h.classList.contains('hidden')) { h.classList.add('hidden'); this.showHistory(); }
    },

    quickAddStamps(qty) {
        FidelityModule.addStamps(this.currentFidelityCustomer, qty);
        this.openFidelityDetail(this.currentFidelityCustomer);
        this.loadFidelity();
    },

    showFidelityCard() {
        if (!this.currentFidelityCustomer) return; // ← Corretto

        const fidelity = FidelityModule.getFidelityCustomer(this.currentFidelityCustomer);
        const customer = CustomersModule.getCustomerById(this.currentFidelityCustomer);

        if (!fidelity || !customer) return;

        this.displayFidelityCard(customer, fidelity);
    },

    resendFidelityCard() {
        if (!this.currentFidelityCustomer) return; // ← Corretto

        const customer = CustomersModule.getCustomerById(this.currentFidelityCustomer);

        if (!customer) {
            Utils.showToast("❌ Cliente non trovato", "error");
            return;
        }

        if (!customer.phone) {
            Utils.showToast("❌ Cliente senza numero di telefono", "error");
            return;
        }

        const confirm = window.confirm(
            `Inviare il messaggio di benvenuto fidelity a:\n\n` +
            `${customer.firstName} ${customer.lastName}\n` +
            `📞 ${customer.phone}\n\n` +
            `Continuare?`
        );

        if (!confirm) return;

        // Invia tramite WhatsApp
        WhatsAppModule.sendWelcomeMessage(customer);

        Utils.showToast("✅ Messaggio WhatsApp aperto!", "success");
    },

    displayFidelityCard(customer, fidelity) {
        // I bollini in fidelity.stamps sono già quelli "attuali" (sotto i 10): i premi si contano a parte
        const availableRewards = FidelityModule.getAvailableRewards(fidelity.customerId).length;
        const currentStamps = fidelity.stamps % CONFIG.FIDELITY.STAMPS_FOR_REWARD;

        const cardHTML = `
        <div class="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center p-4 z-50" onclick="this.remove()">
            <div class="bg-gradient-to-br from-purple-500 to-pink-500 text-white p-8 rounded-3xl shadow-2xl max-w-md" onclick="event.stopPropagation()">
                <div class="text-center mb-6">
                    <h2 class="text-3xl font-bold">🎁 Bollini Fidelity</h2>
                    <p class="text-lg mt-2">${customer.firstName} ${customer.lastName}</p>
                </div>
                
                <div class="bg-white/20 backdrop-blur rounded-2xl p-6 mb-6">
                    <div class="text-center mb-4">
                        <p class="text-sm opacity-90">Bollini Attuali</p>
                        <p class="text-6xl font-bold">${currentStamps}</p>
                        <p class="text-sm opacity-75">su ${CONFIG.FIDELITY.STAMPS_FOR_REWARD}</p>
                    </div>
                    
                    <div class="flex justify-center gap-2 mb-4 flex-wrap">
                        ${Array.from({ length: CONFIG.FIDELITY.STAMPS_FOR_REWARD }, (_, i) =>
            `<div class="w-8 h-8 rounded-full ${i < currentStamps ? 'bg-yellow-400' : 'bg-white/30'}"></div>`
        ).join('')}
                    </div>
                </div>
                
                <div class="bg-white/20 backdrop-blur rounded-2xl p-4 mb-6">
                    <p class="text-center">
                        <span class="text-4xl font-bold">${availableRewards}</span>
                        <span class="text-lg"> Premi Disponibili</span>
                    </p>
                </div>
                
                <div class="text-center text-sm opacity-75">
                    <p>Totale bollini raccolti: ${fidelity.totalStamps || 0}</p>
                    <p class="mt-1">Membro dal ${Utils.formatDate(fidelity.joinedAt)}</p>
                </div>
                
                <button onclick="this.closest('.fixed').remove()" 
                        class="w-full mt-6 bg-white text-purple-600 py-3 rounded-xl font-bold hover:bg-gray-100">
                    ✕ Chiudi
                </button>
            </div>
        </div>
        `;

        document.body.insertAdjacentHTML('beforeend', cardHTML);
    },

    openCustomStamps() {
        document.getElementById('custom-stamps-input').value = '';
        this.openModal('custom-stamps-modal');
    },

    saveCustomStamps(confermato = false) {
        const qty = parseInt(document.getElementById('custom-stamps-input').value);
        if (!qty || qty < 1) {
            Utils.showToast("Inserisci un numero valido", "error");
            return;
        }
        if (qty > 10 && confermato !== true) {
            this.chiediConfermaMoltiBollini(this.currentFidelityCustomer, qty, "app.saveCustomStamps(true)");
            return;
        }
        const conf = document.getElementById('molti-bollini-overlay');
        if (conf) conf.remove();

        // L'avviso WhatsApp lo propone già addStamps (un solo riquadro)
        FidelityModule.addStamps(this.currentFidelityCustomer, qty);

        this.closeModal('custom-stamps-modal');
        this.openFidelityDetail(this.currentFidelityCustomer);
        this.loadFidelity();
    },

    removeStampsFromCustomer(customerId) {
        const fidelity = FidelityModule.getFidelityCustomer(customerId);

        if (!fidelity) {
            Utils.showToast("Cliente non nel programma fidelity", "error");
            return;
        }

        if (fidelity.stamps === 0) {
            Utils.showToast("⚠️ Il cliente non ha bollini da rimuovere", "warning");
            return;
        }

        // ⚠️ CONFERMA CON AVVISO
        const stampsToRemove = prompt(
            `⚠️ ATTENZIONE: RIMOZIONE BOLLINI ⚠️\n\n` +
            `Cliente ha attualmente ${fidelity.stamps} bollini.\n\n` +
            `Quanti bollini vuoi RIMUOVERE?\n` +
            `(Questa azione è irreversibile)`,
            '1'
        );

        if (!stampsToRemove) return; // Annullato

        const stamps = parseInt(stampsToRemove);

        if (isNaN(stamps) || stamps <= 0) {
            Utils.showToast("❌ Numero non valido", "error");
            return;
        }

        if (stamps > fidelity.stamps) {
            Utils.showToast(`⚠️ Il cliente ha solo ${fidelity.stamps} bollini`, "warning");
            return;
        }

        // ⚠️ SECONDA CONFERMA
        if (!confirm(
            `⚠️ CONFERMA RIMOZIONE ⚠️\n\n` +
            `Stai per RIMUOVERE ${stamps} bollini.\n\n` +
            `Bollini attuali: ${fidelity.stamps}\n` +
            `Bollini dopo: ${fidelity.stamps - stamps}\n\n` +
            `Sei sicuro?`
        )) {
            Utils.showToast("Operazione annullata", "info");
            return;
        }

        // Chiedi motivo (opzionale)
        const reason = prompt(
            `Motivo della rimozione?\n(opzionale, per cronologia)`,
            'Correzione errore'
        );

        // Rimuovi bollini
        FidelityModule.removeStamps(customerId, stamps, reason || 'Correzione manuale');

        // Ricarica dettagli
        this.openFidelityDetail(customerId);

        Utils.showToast(`✅ Rimossi ${stamps} bollini`, "success");
    },

    showHistory() {
        const history = document.getElementById('fidelity-detail-history');
        history.classList.toggle('hidden');

        if (!history.classList.contains('hidden')) {
            const fidelity = FidelityModule.getFidelityCustomer(this.currentFidelityCustomer);
            const historyHtml = fidelity.history.slice().reverse().map(h => `
            <div class="border-b py-2" ${h.annullato ? 'style="opacity:.55;"' : ''}>
                <p class="text-sm font-medium" ${h.annullato ? 'style="text-decoration:line-through;"' : ''}>${h.type === 'aggiunta_annullata' ? '↩️ Aggiunta annullata (−' + h.stamps + ' bollini' + (h.premiTolti ? ', premio tolto' : '') + ')' : h.type === 'earned' ? '+ ' + h.stamps + ' bollini' : h.type === 'reward_earned' ? '🎁 Premio guadagnato' : h.type === 'reward_redeemed' ? '✅ Premio ritirato' + (h.description && !/pasta fresca omaggio|^Premio fidelity$/i.test(h.description) ? ': ' + h.description : '') : h.type === 'stamps_removed' ? '− bollini tolti' : h.type}</p>
                <p class="text-xs text-gray-500">${Utils.formatDateTime(h.date)}${h.annullato ? ' · annullato' : ''}</p>
                ${h.type === 'earned' && !h.annullato && !h.orderId ? `<button type="button" onclick="app.annullaAggiuntaBollini('${fidelity.customerId || this.currentFidelityCustomer}', '${h.id}')" style="background:#f6e0bb; color:#563522; border-radius:8px; padding:4px 12px; min-height:36px; font-size:13px; font-weight:700; margin-top:4px;">↩️ Annulla questa aggiunta</button>` : ''}
            </div>
        `).join('');
            document.getElementById('fidelity-history-list').innerHTML = historyHtml || '<p class="text-sm text-gray-500">Nessuna cronologia</p>';
        }
    },

    showAllFidelityCustomers() {
        this.resetAllFidelity();
    },

    deleteFidelityCustomer(customerId) {
        if (confirm("Eliminare questo cliente dal programma fidelity?")) {
            if (FidelityModule.removeCustomer(customerId)) {
                this.loadFidelity();
            }
        }
    },

    loadCoupons() {
        const campaigns = CouponsModule.getAllCampaigns();
        this.displayCampaigns(campaigns);
    },

    displayCampaigns(campaigns) {
        const container = document.getElementById('campaigns-list');
        if (!container) return;

        // ✅ NUOVO: Banner campagna attiva oggi
        const today = Utils.today();
        const activeTodayCampaigns = campaigns.filter(c =>
            c.active && OrdersModule.isDateInCampaign(today, c)
        );

        let html = '';

        // Mostra banner solo se c'è campagna attiva oggi
        if (activeTodayCampaigns.length > 0) {
            const campaign = activeTodayCampaigns[0];
            html += `
            <div class="bg-gradient-to-r from-green-400 to-blue-500 text-white rounded-lg shadow-lg p-6 mb-6">
                <div class="flex items-center justify-between">
                    <div>
                        <h3 class="text-2xl font-bold mb-2">🟢 Campagna Attiva Oggi!</h3>
                        <p class="text-lg mb-1"><strong>${campaign.name}</strong></p>
                        <p class="text-sm opacity-90">${campaign.description}</p>
                    </div>
                    <button 
                        onclick="App.openWalkInPurchaseModal()" 
                        class="bg-white text-blue-600 px-6 py-3 rounded-lg font-bold hover:bg-gray-100 shadow-lg transition">
                        📦 Registra Acquisto in Negozio
                    </button>
                </div>
            </div>
        `;
        }

        // Mostra campagne
        if (campaigns.length === 0) {
            container.innerHTML = '<p class="text-center text-gray-500 py-8">Nessuna campagna attiva</p>';
            return;
        }

        html += campaigns.map(c => {
            if (!c || !c.id) return '';
            const eligible = this.getEligibleCustomers(c);
            const assigned = eligible.filter(cust => {
                const customer = CustomersModule.getCustomerById(cust.customerId);
                return customer?.coupons?.some(cp => cp.campaignId === c.id);
            }).length;

            return `
        <div class="bg-white rounded-lg shadow-lg overflow-hidden">
            <div class="bg-gradient-to-r from-pink-500 to-purple-500 text-white p-4">
                <h3 class="text-xl font-bold">${c.name}</h3>
                <p class="text-sm">${c.description}</p>
            </div>
            
            <div class="p-4">
                <div class="grid grid-cols-2 gap-3 mb-3">
                    <div class="bg-gray-50 p-3 rounded">
                        <p class="text-xs text-gray-600">Clienti idonei</p>
                        <p class="text-2xl font-bold">${eligible.length}</p>
                    </div>
                    <div class="bg-green-50 p-3 rounded">
                        <p class="text-xs text-gray-600">Coupon assegnati</p>
                        <p class="text-2xl font-bold text-green-600">${assigned}</p>
                    </div>
                </div>
                
                <p class="text-sm text-gray-600 mb-2">📅 ${this.formatCampaignDates(c)}</p>
                <p class="text-sm text-gray-600 mb-3">⏰ Scade: ${Utils.formatDate(c.expiryDate)}</p>
                
                <div class="flex gap-2">
                    <button onclick="app.assignCoupons('${c.id}')" class="flex-1 bg-pink-600 text-white px-4 py-2 rounded hover:bg-pink-700">
                        Assegna Coupon
                    </button>
                    <button onclick="app.editCampaign('${c.id}')" class="flex-1 bg-blue-600 text-white px-4 py-2 rounded hover:bg-blue-700">
                        ✏️ Modifica
                    </button>
                    <button onclick="app.viewCampaignDetails('${c.id}')" class="bg-gray-600 text-white px-4 py-2 rounded hover:bg-gray-700">
                        👁️
                    </button>
                    <button onclick="app.deleteCampaign('${c.id}')" class="bg-red-600 text-white px-4 py-2 rounded hover:bg-red-700">
                        🗑️
                    </button>
                </div>
            </div>
        </div>
        `;
        }).join('');

        container.innerHTML = html;
    },

    getEligibleCustomers(campaign) {
        if (!campaign || !campaign.dateType) {
            console.warn('Campagna senza dateType:', campaign);
            return [];
        }

        let orders = [];

        if (campaign.dateType === 'single' || campaign.dateType === 'multiple') {
            orders = OrdersModule.getAllOrders('recent').filter(o =>
                campaign.dates && campaign.dates.includes(o.deliveryDate)
            );
        } else if (campaign.dateType === 'range') {
            orders = OrdersModule.getAllOrders('recent').filter(o =>
                o.deliveryDate >= campaign.dateFrom && o.deliveryDate <= campaign.dateTo
            );
        }

        const customerIds = [...new Set(orders.map(o => o.customerId))];
        return customerIds.map(id => ({ customerId: id }));
    },

    openNewCampaignModal() {
        document.getElementById('campaign-name').value = '';
        document.getElementById('campaign-description').value = '';
        document.getElementById('campaign-date-from').value = '';
        document.getElementById('campaign-date-to').value = '';
        document.getElementById('campaign-expiry').value = '';
        this.openModal('new-campaign-modal');
    },

    toggleCampaignDateInputs() {
        const type = document.getElementById('campaign-date-type').value;

        document.getElementById('date-single-input').classList.add('hidden');
        document.getElementById('date-multiple-input').classList.add('hidden');
        document.getElementById('date-range-input').classList.add('hidden');

        if (type === 'single') {
            document.getElementById('date-single-input').classList.remove('hidden');
        } else if (type === 'multiple') {
            document.getElementById('date-multiple-input').classList.remove('hidden');
        } else if (type === 'range') {
            document.getElementById('date-range-input').classList.remove('hidden');
        }
    },

    saveCampaign() {
        const name = document.getElementById('campaign-name').value;
        const description = document.getElementById('campaign-description').value;
        const dateType = document.getElementById('campaign-date-type').value;
        const expiryDate = document.getElementById('campaign-expiry').value;

        if (!name || !description || !expiryDate) {
            Utils.showToast("Compila tutti i campi obbligatori", "error");
            return;
        }

        let campaignData = {
            name,
            description,
            dateType,
            expiryDate
        };

        // Gestisci date in base al tipo
        if (dateType === 'single') {
            const date = document.getElementById('campaign-date-single').value;
            if (!date) {
                Utils.showToast("Seleziona una data", "error");
                return;
            }
            campaignData.dates = [date];
        } else if (dateType === 'multiple') {
            const datesStr = document.getElementById('campaign-dates-multiple').value;
            if (!datesStr) {
                Utils.showToast("Inserisci almeno una data", "error");
                return;
            }
            campaignData.dates = datesStr.split(',').map(d => d.trim()).filter(d => d);
        } else if (dateType === 'range') {
            const dateFrom = document.getElementById('campaign-date-from').value;
            const dateTo = document.getElementById('campaign-date-to').value;
            if (!dateFrom || !dateTo) {
                Utils.showToast("Seleziona entrambe le date", "error");
                return;
            }
            campaignData.dateFrom = dateFrom;
            campaignData.dateTo = dateTo;
        }

        CouponsModule.createCampaign(campaignData);
        this.closeModal('new-campaign-modal');
        this.loadCoupons();
    },

    assignCoupons(campaignId) {
        const campaign = CouponsModule.getCampaignById(campaignId);
        if (!campaign) return;

        const eligible = this.getEligibleCustomers(campaign);

        if (eligible.length === 0) {
            Utils.showToast("Nessun cliente idoneo", "info");
            return;
        }

        if (confirm(`Assegnare coupon a ${eligible.length} clienti?`)) {
            let assigned = 0;
            eligible.forEach(e => {
                const customer = CustomersModule.getCustomerById(e.customerId);
                if (!customer) return;

                // Controlla se ha già questo coupon
                if (customer.coupons?.some(c => c.campaignId === campaignId)) return;

                CouponsModule.assignCoupon(e.customerId, campaignId);
                assigned++;
            });

            Utils.showToast(`✅ ${assigned} coupon assegnati!`, "success");
            this.loadCoupons();
        }
    },

    viewCampaignDetails(campaignId) {
        const campaign = CouponsModule.getCampaignById(campaignId);
        if (!campaign) {
            Utils.showToast("Campagna non trovata", "error");
            return;
        }

        const eligible = this.getEligibleCustomers(campaign);

        const html = `
        <div class="space-y-3">
            <h3 class="font-bold text-lg">${campaign.name}</h3>
            <p class="text-sm text-gray-600">${campaign.description}</p>
            
            <div class="bg-gray-50 p-3 rounded">
                <h4 class="font-bold mb-2">Clienti idonei (${eligible.length})</h4>
                ${eligible.map(e => {
            const customer = CustomersModule.getCustomerById(e.customerId);
            const hasCoupon = customer?.coupons?.some(c => c.campaignId === campaignId);
            return `
                        <div class="flex justify-between items-center py-1 border-b">
                            <span class="text-sm">${customer?.firstName} ${customer?.lastName}</span>
                            ${hasCoupon ? '<span class="text-green-600 text-xs">✓ Assegnato</span>' : '<span class="text-gray-400 text-xs">Non assegnato</span>'}
                        </div>
                    `;
        }).join('')}
            </div>
        </div>
    `;

        const div = document.createElement('div');
        div.innerHTML = `
        <div class="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50" onclick="this.remove()">
            <div class="bg-white rounded-lg p-6 max-w-2xl max-h-[80vh] overflow-y-auto" onclick="event.stopPropagation()">
                ${html}
                <button onclick="this.parentElement.parentElement.remove()" class="w-full mt-4 bg-gray-200 px-4 py-2 rounded">Chiudi</button>
            </div>
        </div>
    `;
        document.body.appendChild(div);
    },

    deleteCampaign(campaignId) {
        if (confirm("Eliminare questa campagna? I coupon già assegnati rimarranno validi.")) {
            CouponsModule.deleteCampaign(campaignId);
            this.loadCoupons();
        }
    },

    editCampaign(campaignId) {
        const campaign = CouponsModule.getCampaignById(campaignId);
        if (!campaign) {
            Utils.showToast("Campagna non trovata", "error");
            return;
        }

        // Crea modal di modifica
        const modalHtml = `
        <div class="space-y-4">
            <h3 class="text-xl font-bold">✏️ Modifica Campagna</h3>
            
            <div>
                <label class="block text-sm font-bold mb-1">Nome campagna</label>
                <input type="text" id="edit-campaign-name" value="${campaign.name}" 
                    class="w-full px-3 py-2 border rounded">
            </div>
            
            <div>
                <label class="block text-sm font-bold mb-1">Descrizione (cosa include lo sconto)</label>
                <textarea id="edit-campaign-description" rows="3"
                    class="w-full px-3 py-2 border rounded"
                    placeholder="Es: 20% di sconto su ordini da 20€">${campaign.description}</textarea>
                <p class="text-xs text-gray-500 mt-1">💡 Questa descrizione apparirà nel messaggio WhatsApp</p>
            </div>
            
            <div>
                <label class="block text-sm font-bold mb-1">Data scadenza</label>
                <input type="date" id="edit-campaign-expiry" value="${campaign.expiryDate}"
                    class="w-full px-3 py-2 border rounded">
            </div>
            
            <div class="flex gap-2">
                <button onclick="document.getElementById('edit-campaign-modal').remove()" 
                    class="flex-1 bg-gray-500 text-white px-4 py-2 rounded hover:bg-gray-600">
                    Annulla
                </button>
                <button onclick="app.saveEditedCampaign('${campaignId}')" 
                    class="flex-1 bg-blue-600 text-white px-4 py-2 rounded hover:bg-blue-700">
                    💾 Salva
                </button>
            </div>
        </div>
    `;

        const div = document.createElement('div');
        div.id = 'edit-campaign-modal';
        div.innerHTML = `
        <div class="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50" onclick="this.remove()">
            <div class="bg-white rounded-lg p-6 max-w-md w-full" onclick="event.stopPropagation()">
                ${modalHtml}
            </div>
        </div>
    `;
        document.body.appendChild(div);
    },

    saveEditedCampaign(campaignId) {
        const name = document.getElementById('edit-campaign-name').value;
        const description = document.getElementById('edit-campaign-description').value;
        const expiryDate = document.getElementById('edit-campaign-expiry').value;

        if (!name || !description || !expiryDate) {
            Utils.showToast("❌ Compila tutti i campi", "error");
            return;
        }

        CouponsModule.updateCampaign(campaignId, {
            name,
            description,
            expiryDate
        });

        document.getElementById('edit-campaign-modal').remove();
        this.loadCoupons();
    },

    formatCampaignDates(campaign) {
        if (campaign.dateType === 'single') {
            return `Ritiro: ${Utils.formatDate(campaign.dates[0])}`;
        } else if (campaign.dateType === 'multiple') {
            return `Ritiri: ${campaign.dates.map(d => Utils.formatDate(d)).join(', ')}`;
        } else {
            return `Ritiri dal ${Utils.formatDate(campaign.dateFrom)} al ${Utils.formatDate(campaign.dateTo)}`;
        }
    },

    // ✅ NUOVO: Modal acquisto in negozio
    openWalkInPurchaseModal() {
        const today = Utils.today();
        const activeCampaign = CouponsModule.campaigns.find(c =>
            c.active && OrdersModule.isDateInCampaign(today, c)
        );

        if (!activeCampaign) {
            Utils.showToast("❌ Nessuna campagna attiva oggi", "error");
            return;
        }

        const customerOptions = CustomersModule.customers
            .map(c => `<option value="${c.id}">${c.firstName} ${c.lastName}</option>`)
            .join('');

        const modalHtml = `
        <div class="space-y-responsive">
            <h3 class="modal-heading-responsive">📦 Registra Acquisto in Negozio</h3>
            
            <div class="form-group-responsive">
                <label>Cliente</label>
                <select id="walkin-customer-id" class="select-responsive">
                    <option value="">Seleziona cliente...</option>
                    ${customerOptions}
                </select>
            </div>
            
            <div class="alert-box-responsive" style="background-color: #dbeafe; border-left: 4px solid #3b82f6;">
                <h4 style="font-weight: 700; margin-bottom: 0.25rem;">Campagna attiva oggi:</h4>
                <p style="font-size: 1.125rem; font-weight: 600;">${activeCampaign.name}</p>
                <p style="font-size: 0.875rem; color: #6b7280;">${activeCampaign.description}</p>
            </div>
            
            <p style="color: #16a34a; font-weight: 600;">✅ Il cliente riceverà automaticamente il coupon</p>
            
            <div class="button-group-responsive">
                <button onclick="document.getElementById('walkin-purchase-modal').remove()" class="btn-responsive btn-secondary-responsive" style="flex: 1;">
                    Annulla
                </button>
                <button onclick="App.confirmWalkInPurchase()" class="btn-responsive btn-primary-responsive" style="flex: 1;">
                    Conferma e Invia WhatsApp
                </button>
            </div>
        </div>
        `;

        const div = document.createElement('div');
        div.id = 'walkin-purchase-modal';
        div.innerHTML = `
        <div class="modal-overlay" onclick="this.parentElement.remove()">
            <div class="modal-content-responsive" onclick="event.stopPropagation()">
                ${modalHtml}
            </div>
        </div>
        `;
        document.body.appendChild(div);
    },

    // ✅ NUOVO: Conferma acquisto in negozio
    confirmWalkInPurchase() {
        const customerId = document.getElementById('walkin-customer-id').value;

        if (!customerId) {
            Utils.showToast("❌ Seleziona un cliente", "error");
            return;
        }

        // Registra acquisto e assegna coupon
        const result = CouponsModule.registerWalkInPurchase(customerId);

        if (result) {
            // Chiudi modal
            document.getElementById('walkin-purchase-modal')?.remove();

            // Chiedi conferma WhatsApp
            if (confirm(`Inviare coupon "${result.campaign.name}" a ${result.customer.firstName} su WhatsApp?`)) {
                WhatsAppModule.sendCouponMessage(result.customer, result.coupon);
            }

            // Ricarica lista coupon
            this.loadCoupons();
        }
    },

    // Finestra dei premi disponibili di un cliente: si riscuote un premio alla volta
    showAvailableRewards(customerId) {
        const rewards = FidelityModule.getAvailableRewards(customerId);
        if (rewards.length === 0) {
            Utils.showToast("Nessun premio disponibile", "info");
            return;
        }
        this.renderRewardsOverlay(customerId);
    },

    // Testo da mostrare per un premio (i vecchi premi dicevano "pasta fresca omaggio": ora è generico)
    testoPremio(r) {
        if (!r) return 'Premio fidelity';
        if (r.redeemedItem) return r.redeemedItem;
        if (!r.description || /pasta fresca omaggio/i.test(r.description)) return 'Premio fidelity';
        return r.description;
    },

    // Chiede cosa ritira il cliente (puoi scrivere qualsiasi cosa, o lasciare vuoto)
    chiediCosaRitira(customerId, rewardId) {
        const vecchia = document.getElementById('ritiro-premio-overlay');
        if (vecchia) vecchia.remove();
        const div = document.createElement('div');
        div.id = 'ritiro-premio-overlay';
        div.innerHTML = `
        <div class="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4" onclick="document.getElementById('ritiro-premio-overlay').remove()">
            <div class="rounded-lg p-5 max-w-md w-full" style="background:#f9dcb1;" onclick="event.stopPropagation()">
                <h3 class="font-bold text-lg mb-1" style="color:#563522;">🎁 Cosa ritira il cliente?</h3>
                <p class="text-sm mb-3" style="color:#563522;">Scrivilo qui così resta nella cronologia (puoi anche lasciare vuoto).</p>
                <input type="text" id="ritiro-premio-testo" maxlength="80" autocomplete="off" placeholder="Es. 1 kg di tortellini"
                    class="w-full px-4 py-3 border-2 border-gray-300 rounded-lg focus:outline-none text-lg bg-white">
                <div class="flex flex-wrap gap-2 mt-3">
                    ${['Pasta fresca', 'Dolce', 'Gastronomia', 'Sconto'].map(t => `<button type="button" onclick="document.getElementById('ritiro-premio-testo').value='${t}'" class="px-3 py-2 rounded-full text-sm font-medium" style="background:#fdf1de; color:#563522;">${t}</button>`).join('')}
                </div>
                <div class="grid grid-cols-2 gap-2 mt-4">
                    <button type="button" onclick="document.getElementById('ritiro-premio-overlay').remove()" class="py-3 rounded-lg font-bold bg-white" style="color:#563522;">Annulla</button>
                    <button type="button" onclick="app.confermaRitiroPremio('${customerId}', '${rewardId}')" class="py-3 rounded-lg font-bold text-white bg-green-600">✓ Conferma ritiro</button>
                </div>
            </div>
        </div>`;
        document.body.appendChild(div);
        setTimeout(() => { const i = document.getElementById('ritiro-premio-testo'); if (i) i.focus(); }, 50);
    },

    renderRewardsOverlay(customerId) {
        // Chiude la finestra precedente (se aperta) e la ridisegna con i premi rimasti
        const vecchia = document.getElementById('rewards-overlay');
        if (vecchia) vecchia.remove();

        const rewards = FidelityModule.getAvailableRewards(customerId);
        if (rewards.length === 0) return;

        const customer = CustomersModule.getCustomerById(customerId);
        const nome = customer ? `${customer.firstName || ''} ${customer.lastName || ''}`.trim() : 'cliente';

        const div = document.createElement('div');
        div.id = 'rewards-overlay';
        div.innerHTML = `
        <div class="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4" onclick="document.getElementById('rewards-overlay').remove()">
            <div class="bg-white rounded-lg p-6 max-w-md w-full" onclick="event.stopPropagation()">
                <h3 class="font-bold text-lg mb-1">🎁 Premi di ${nome}</h3>
                <p class="text-sm text-gray-600 mb-3">${rewards.length === 1 ? 'C\'è 1 premio da riscuotere.' : `Ci sono ${rewards.length} premi da riscuotere: tocca "Riscuoti" su quello che il cliente ritira adesso.`}</p>
                <div class="space-y-2">
                    ${rewards.map((r, i) => `
                        <div class="flex justify-between items-center bg-green-50 p-3 rounded">
                            <span>${rewards.length > 1 ? `<b>${i + 1}.</b> ` : ''}${this.testoPremio(r)}</span>
                            <button onclick="app.redeemRewardConfirm('${customerId}', '${r.id}')" class="bg-green-600 text-white px-3 py-1 rounded">Riscuoti</button>
                        </div>
                    `).join('')}
                </div>
                <button onclick="document.getElementById('rewards-overlay').remove()" class="w-full mt-4 bg-gray-200 px-4 py-2 rounded">Chiudi</button>
            </div>
        </div>
    `;
        document.body.appendChild(div);
    },

    redeemRewardConfirm(customerId, rewardId) {
        const premio = FidelityModule.getFidelityCustomer(customerId)?.rewards.find(r => r.id === rewardId);
        if (!premio || premio.redeemed) {
            Utils.showToast("⚠️ Questo premio risulta già riscosso", "warning");
            this.renderRewardsOverlay(customerId);
            return;
        }
        this.chiediCosaRitira(customerId, rewardId);
    },

    confermaRitiroPremio(customerId, rewardId) {
        const campo = document.getElementById('ritiro-premio-testo');
        const articolo = campo ? campo.value.trim() : '';
        const finestra = document.getElementById('ritiro-premio-overlay');
        if (finestra) finestra.remove();

        const premio = FidelityModule.getFidelityCustomer(customerId)?.rewards.find(r => r.id === rewardId);
        if (!premio || premio.redeemed) {
            Utils.showToast("⚠️ Questo premio risulta già riscosso", "warning");
            this.renderRewardsOverlay(customerId);
            return;
        }

        // Riscuote SOLO il premio scelto
        if (!FidelityModule.redeemReward(customerId, rewardId, articolo)) return;

        Utils.showToast("✅ Premio riscosso!", "success");

        const rimasti = FidelityModule.getAvailableRewards(customerId).length;

        // Aggiorna la finestra (mostra i premi ancora da riscuotere) e la pagina Fidelity
        this.renderRewardsOverlay(customerId);
        this.loadFidelity();

        // Un solo riquadro per avvisare il cliente su WhatsApp
        const customer = CustomersModule.getCustomerById(customerId);
        if (customer && customer.phone) {
            WhatsAppModule.chiediInvio(
                '🎁 Premio riscosso!\n\nAvvisare il cliente su WhatsApp?',
                () => WhatsAppModule.sendRewardRedeemedMessage(customer, premio, rimasti)
            );
        }
    },

    loadPreparation() {
        this.popolaAnni('prep-year-filter');
        const date = document.getElementById('prep-date').value;
        // Le tendine aperte si dimenticano solo cambiando giorno (non a ogni spunta)
        if (this.prepDataCorrente !== date) {
            this.openPreparationItems.clear();
            this.prepCompletati = new Set();
            this.prepDataCorrente = date;
        }
        if (!date) {
            Utils.showToast("Seleziona una data", "warning");
            return;
        }

        const orders = OrdersModule.getOrdersByDeliveryDate(date).filter(o =>
            o.status !== 'delivered' && o.status !== 'cancelled'
        );

        if (orders.length === 0) {
            this.prepOrdiniCorrenti = [];
            this.aggiornaToggleVista();
            document.getElementById('preparation-list').innerHTML =
                '<p class="text-center text-gray-500 py-8">📦 Nessun ordine da preparare per questa data</p>';
            return;
        }

        const byProduct = {};
        orders.forEach(order => {
            order.items.forEach(item => {
                const product = ProductsModule.getProductById(item.productId);
                if (!product) return;

                if (!byProduct[item.productId]) {
                    byProduct[item.productId] = {
                        productId: item.productId,
                        productName: product.name,
                        totalQty: 0,
                        orders: []
                    };
                }

                byProduct[item.productId].totalQty += item.quantity;
                byProduct[item.productId].orders.push({
                    orderId: order.id,
                    orderNumber: order.orderNumber,
                    customerId: order.customerId,
                    customerName: CustomersModule.getFullName(order.customerId),
                    quantity: item.quantity
                });
            });
        });

        this.prepOrdiniCorrenti = orders;
        this.renderPreparazione(Object.values(byProduct));
    },

    // Sceglie la vista: "Per prodotto" (come prima) o "Per ordine" (assemblaggio)
    renderPreparazione(products) {
        this.aggiornaToggleVista();
        if (this.prepVista === 'ordine') {
            this.displayPreparationPerOrdine(this.prepOrdiniCorrenti || []);
        } else {
            this.displayPreparation(products);
        }
    },

    impostaPrepVista(vista) {
        this.prepVista = vista === 'ordine' ? 'ordine' : 'prodotto';
        this.ricaricaPreparazione();
    },

    // Rinfresca la Preparazione sia con la data singola sia con il filtro mese/anno
    ricaricaPreparazione() {
        const data = document.getElementById('prep-date');
        const mese = document.getElementById('prep-month-filter');
        const anno = document.getElementById('prep-year-filter');
        if (data && data.value) this.loadPreparation();
        else if ((mese && mese.value) || (anno && anno.value)) this.applyPrepFilters();
        else this.loadPreparation();
    },

    aggiornaToggleVista() {
        const on = 'background:#563522; color:#fff;';
        const off = 'background:#fdf1de; color:#563522;';
        const p = document.getElementById('prep-vista-prodotto');
        const o = document.getElementById('prep-vista-ordine');
        if (p) p.style.cssText = this.prepVista === 'ordine' ? off : on;
        if (o) o.style.cssText = this.prepVista === 'ordine' ? on : off;
        // L'ordinamento si sceglie solo nella vista "Per ordine"
        const barra = document.getElementById('prep-ordinamento');
        if (barra) {
            barra.style.display = this.prepVista === 'ordine' ? 'flex' : 'none';
            const num = this.ordinamentoPrep() === 'numero';
            const bn = document.getElementById('prep-ord-numero');
            const bo = document.getElementById('prep-ord-orario');
            if (bn) bn.style.cssText = num ? on : off;
            if (bo) bo.style.cssText = num ? off : on;
        }
    },

    // Come ordinare gli ordini nella vista "Per ordine": 'orario' (mattina/pomeriggio) oppure 'numero' (numero d'ordine)
    ordinamentoPrep() {
        try { return localStorage.getItem('prepOrdinamento') === 'numero' ? 'numero' : 'orario'; } catch (e) { return 'orario'; }
    },

    impostaOrdinamentoPrep(come) {
        try { localStorage.setItem('prepOrdinamento', come === 'numero' ? 'numero' : 'orario'); } catch (e) {}
        this.aggiornaToggleVista();
        this.ricaricaPreparazione();
    },

    // Vista "Per ordine": ogni ordine con i suoi prodotti da spuntare (controllo incrociato della sera)
    displayPreparationPerOrdine(orders) {
        const container = document.getElementById('preparation-list');
        // Prima quelli ancora da fare, in fondo i pronti
        const perNumero = this.ordinamentoPrep() === 'numero';
        const numero = (a, b) => String(a.orderNumber || '').localeCompare(String(b.orderNumber || ''), undefined, {numeric: true});
        const ordinati = [...orders].sort((a, b) =>
            ((a.status === 'ready') - (b.status === 'ready')) ||
            (perNumero
                ? (String(a.deliveryDate || '').localeCompare(String(b.deliveryDate || '')) || numero(a, b) || this.chiaveOrarioPrep(a).localeCompare(this.chiaveOrarioPrep(b)))
                : (this.chiaveOrarioPrep(a).localeCompare(this.chiaveOrarioPrep(b)) || numero(a, b))));
        this.prontiAperti = this.prontiAperti || new Set();
        const scrollY = window.scrollY;

        if (ordinati.length === 0) {
            container.innerHTML = '<p class="text-center text-gray-500 py-8">📦 Nessun ordine da preparare per questa data</p>';
            return;
        }

        container.innerHTML = ordinati.map(order => {
            const fase = OrdersModule.fase(order);
            const pronto = order.status === 'ready';
            const mancanti = OrdersModule.mancantiAssemblaggio(order);
            const nonFatti = (order.items || []).filter(i => !i.prepared).length;
            const fatti = (order.items || []).length - nonFatti;
            const bordo = pronto ? '#16a34a' : (fase === 'assemble' ? '#f59e0b' : '#93c5fd');
            const etichetta = pronto ? '<span class="text-xs font-bold px-2 py-1 rounded bg-green-100 text-green-800">✅ Pronto</span>'
                : (fase === 'assemble' ? '<span class="text-xs font-bold px-2 py-1 rounded bg-amber-100 text-amber-800">Da assemblare</span>'
                : '<span class="text-xs font-bold px-2 py-1 rounded bg-blue-100 text-blue-800">Da preparare</span>');
            const righe = (order.items || []).map((item, idx) => {
                const product = ProductsModule.getProductById(item.productId);
                const nome = product ? product.name : 'Prodotto non trovato';
                const qta = product ? Utils.formatProductQuantity(item.quantity, product, item) : item.quantity;
                const notaRiga = this.htmlNotaProdotto(item);
                const vaschette = this.htmlVaschetteBadge(item);
                if (!item.prepared) {
                    return `<div class="mb-2"><div class="flex items-center justify-between gap-2 p-3 rounded-lg" style="background:#fee2e2; border:2px solid #ef4444;">
                        <div><p class="font-bold" style="color:#991b1b;">${nome}</p><p class="text-sm" style="color:#991b1b;">${qta}</p></div>
                        <div class="text-right"><span class="block text-sm font-extrabold mb-1" style="color:#dc2626;">❌ MANCA, non ancora fatto</span>
                        <button type="button" onclick="app.markItemPrepared('${order.id}', ${idx})" class="px-4 py-2 rounded-lg font-bold text-white bg-green-600 hover:bg-green-700">✓ Fatto</button></div></div>${this.htmlVaschetteControllo(order.id, idx, item)}${notaRiga}</div>`;
                }
                if (item.assembled) {
                    return `<div class="mb-2"><button type="button" onclick="app.toggleAssemblato('${order.id}', ${idx})" class="w-full flex items-center justify-between gap-2 p-3 rounded-lg text-left" style="background:#dcfce7; border:2px solid #16a34a;">
                        <div><p class="font-bold" style="color:#166534;">${nome}</p><p class="text-sm" style="color:#166534;">${qta}</p></div>
                        <span class="text-2xl">✅</span></button>${vaschette ? '<div style="padding:0 4px;">' + vaschette + '</div>' : ''}${notaRiga}</div>`;
                }
                return `<div class="mb-2"><button type="button" onclick="app.toggleAssemblato('${order.id}', ${idx})" class="w-full flex items-center justify-between gap-2 p-3 rounded-lg text-left" style="background:#fff; border:2px solid #d6b98c;">
                    <div><p class="font-bold" style="color:#563522;">${nome}</p><p class="text-sm text-gray-600">${qta}</p></div>
                    <span class="text-2xl">⬜</span></button>${vaschette ? '<div style="padding:0 4px;">' + vaschette + '</div>' : ''}${notaRiga}</div>`;
            }).join('');
            let azione;
            if (pronto) {
                azione = `<div class="flex gap-2"><button type="button" onclick="app.riapriOrdine('${order.id}')" class="flex-1 px-4 py-3 rounded-lg font-bold" style="background:#fdf1de; color:#563522;">↩️ Riapri</button>
                    <button type="button" onclick="app.consegnaOrdine('${order.id}')" class="flex-1 px-4 py-3 rounded-lg font-bold text-white bg-gray-600">✓ Consegnato</button></div>`;
            } else {
                azione = `<button type="button" onclick="app.assemblaOrdine('${order.id}')" ${mancanti > 0 ? 'disabled' : ''} class="w-full px-4 py-3 rounded-lg font-bold text-lg text-white ${mancanti > 0 ? 'bg-gray-400 cursor-not-allowed' : 'bg-green-600 hover:bg-green-700'}">✓ Ordine assemblato${mancanti > 0 ? ` (manca ${mancanti})` : ''}</button>`;
            }
            if (pronto) {
                const nome = CustomersModule.getFullName(order.customerId);
                return `<details id="prep-ord-${order.id}" ${this.prontiAperti.has(order.id) ? 'open' : ''} ontoggle="app.ricordaPronto('${order.id}', this.open)" class="bg-white rounded-xl shadow p-4" style="border-left:8px solid #16a34a; opacity:.6;">
                    <summary class="cursor-pointer flex items-center justify-between gap-2">
                        <span><span class="text-2xl font-extrabold" style="color:#563522;">#${order.orderNumber || 'N/A'}</span> <span class="font-bold">${nome}</span></span>
                        <span class="text-xs font-bold px-2 py-1 rounded bg-green-100 text-green-800 whitespace-nowrap">✅ Pronto</span>
                    </summary>
                    <div class="mt-3">${this.htmlNotaOrdine(order)}${righe}</div>
                    <div class="mt-3">${azione}</div>
                </details>`;
            }
            return `<div id="prep-ord-${order.id}" class="bg-white rounded-xl shadow p-4" style="border-left:8px solid ${bordo};">
                <div class="flex items-start justify-between gap-2 mb-3">
                    <div><p class="text-3xl font-extrabold" style="color:#563522;">#${order.orderNumber || 'N/A'}</p>
                        <p class="font-bold">${CustomersModule.getFullName(order.customerId)}</p>
                        ${this.orarioPrep(order) ? `<p class="text-sm font-medium" style="color:#563522;">${this.orarioPrep(order)}</p>` : ''}</div>
                    <div class="text-right">${etichetta}${this.contaNote(order) ? `<span class="inline-block text-xs font-extrabold px-2 py-1 rounded ml-1" style="background:#fff3c4; color:#5c3b00;">📝 ${this.contaNote(order)}</span>` : ''}<p class="text-xs text-gray-500 mt-1">${fatti}/${(order.items || []).length} fatti</p></div>
                </div>
                ${this.htmlNotaOrdine(order)}
                ${righe}
                <div class="mt-3">${azione}</div>
            </div>`;
        }).join('');
        window.scrollTo(0, scrollY);
    },

    ricordaPronto(orderId, aperto) {
        this.prontiAperti = this.prontiAperti || new Set();
        if (aperto) this.prontiAperti.add(orderId); else this.prontiAperti.delete(orderId);
    },

    toggleAssemblato(orderId, itemIndex) {
        const order = OrdersModule.getOrderById(orderId);
        if (!order || !order.items[itemIndex]) return;
        if (order.status === 'ready') {
            Utils.showToast("Ordine già pronto: premi 'Riapri' per modificarlo", "warning");
            return;
        }
        OrdersModule.setItemAssembled(orderId, itemIndex, !order.items[itemIndex].assembled);
        this.ricaricaPreparazione();
    },

    assemblaOrdine(orderId) {
        if (!OrdersModule.markOrderAssembled(orderId)) {
            Utils.showToast("⚠️ Mancano ancora dei prodotti da spuntare", "warning");
            this.ricaricaPreparazione();
            return;
        }
        if (this.prontiAperti) this.prontiAperti.delete(orderId);
        this.ricaricaPreparazione();
        this.loadOrders();
        this.loadDashboard();
        Utils.showToast("✅ Ordine assemblato: ora è Pronto", "success");
    },

    riapriOrdine(orderId) {
        OrdersModule.riapriAssemblaggio(orderId);
        this.ricaricaPreparazione();
        this.loadOrders();
        this.loadDashboard();
    },

    // Dalla lista ordini: apre la Preparazione, vista "Per ordine", sulla data di quell'ordine
    vaiAssemblaggio(orderId) {
        const order = OrdersModule.getOrderById(orderId);
        if (!order) return;
        this.switchTab('preparation');
        const m = document.getElementById('prep-month-filter'); if (m) m.value = '';
        const y = document.getElementById('prep-year-filter'); if (y) y.value = '';
        document.getElementById('prep-date').value = order.deliveryDate || Utils.today();
        this.prepVista = 'ordine';
        this.ricaricaPreparazione();
        const el = document.getElementById('prep-ord-' + orderId);
        if (el) el.scrollIntoView({ block: 'start' });
    },

    // "Consegnato" sempre disponibile; se l'ordine non è pronto chiede conferma
    consegnaOrdine(orderId) {
        const order = OrdersModule.getOrderById(orderId);
        if (!order || order.status === 'delivered' || order.status === 'cancelled') return;
        if (order.status !== 'ready') {
            const fase = OrdersModule.fase(order);
            const motivo = fase === 'prepare' ? 'ha ancora prodotti da preparare' : 'non è stato assemblato';
            if (!confirm(`⚠️ L'ordine #${order.orderNumber || ''} ${motivo}.\n\nSegnarlo comunque come consegnato?`)) return;
        }
        OrdersModule.changeOrderStatus(orderId, 'delivered');
        this.loadOrders();
        this.loadDashboard();
        this.ricaricaPreparazione();
    },

    // Pulsanti "Oggi" e "Domani" della Preparazione
    preparaGiorno(giorniAvanti) {
        const d = new Date();
        d.setDate(d.getDate() + giorniAvanti);
        document.getElementById('prep-date').value = Utils.today(d);
        const m = document.getElementById('prep-month-filter'); if (m) m.value = '';
        const y = document.getElementById('prep-year-filter'); if (y) y.value = '';
        this.loadPreparation();
    },

    // Orario di ritiro di un ordine, per la Preparazione ("ore 10:30", "mattina", "pomeriggio" o vuoto)
    orarioPrep(order) {
        if (!order) return '';
        if (order.deliveryTime) return '🕒 ore ' + order.deliveryTime;
        if (order.deliveryPeriod === 'mattina') return '🕒 mattina';
        if (order.deliveryPeriod === 'pomeriggio') return '🕒 pomeriggio';
        return '';
    },

    // Chiave per mettere gli ordini in fila: prima per giorno, poi ore esatte, poi mattina, poi pomeriggio, poi senza orario
    chiaveOrarioPrep(order) {
        if (!order) return '9';
        const giorno = order.deliveryDate || '';
        if (order.deliveryTime) return giorno + '|0|' + order.deliveryTime;
        if (order.deliveryPeriod === 'mattina') return giorno + '|1|';
        if (order.deliveryPeriod === 'pomeriggio') return giorno + '|2|';
        return giorno + '|3|';
    },

    toggleTendina(productId, idx) {
        const el = document.getElementById(`prep-${idx}`);
        if (!el) return;
        el.classList.toggle('hidden');
        if (el.classList.contains('hidden')) this.openPreparationItems.delete(productId);
        else this.openPreparationItems.add(productId);
    },

    displayPreparation(products) {
        const container = document.getElementById('preparation-list');
        const today = Utils.today();

        // Dentro ogni prodotto: gli ordini in ordine di orario di ritiro
        products.forEach(p => {
            p.orders.sort((a, b) => this.chiaveOrarioPrep(OrdersModule.getOrderById(a.orderId)).localeCompare(this.chiaveOrarioPrep(OrdersModule.getOrderById(b.orderId))));
        });

        // Un prodotto è "completo" quando tutti i suoi ordini sono stati preparati
        const completo = p => p.orders.length > 0 && p.orders.every(o => {
            const order = OrdersModule.getOrderById(o.orderId);
            const item = order && order.items.find(i => i.productId === p.productId);
            return item && item.prepared;
        });
        // Appena un prodotto diventa completo la sua tendina si chiude; i completi vanno in fondo
        const prima = this.prepCompletati || new Set();
        const adesso = new Set();
        products.forEach(p => {
            if (completo(p)) {
                adesso.add(p.productId);
                if (!prima.has(p.productId)) this.openPreparationItems.delete(p.productId);
            }
        });
        this.prepCompletati = adesso;
        products = [...products].sort((a, b) => (completo(a) ? 1 : 0) - (completo(b) ? 1 : 0));

        // Filtra prodotti con ordini preparabili (data non passata)
        const preparableProducts = products.filter(p => {
            return p.orders.some(o => {
                const order = OrdersModule.getOrderById(o.orderId);
                return order && order.deliveryDate >= today;
            });
        }).map(p => {
            // Filtra solo ordini con data non passata
            return {
                ...p,
                orders: p.orders.filter(o => {
                    const order = OrdersModule.getOrderById(o.orderId);
                    return order && order.deliveryDate >= today;
                })
            };
        });

        if (preparableProducts.length === 0) {
            container.innerHTML = '<p class="text-center text-gray-500 py-8">Nessun ordine da preparare per questa data</p>';
            return;
        }

        container.innerHTML = products.map((p, idx) => {
            const date = document.getElementById('prep-date').value;
            const allPrepared = p.orders.every(o => {
                const order = OrdersModule.getOrderById(o.orderId);
                const item = order.items.find(i => i.productId === p.productId);
                return item?.prepared;
            });

            return `
            <div class="bg-gradient-to-r from-orange-50 to-red-50 border-2 border-orange-300 rounded-lg overflow-hidden" ${allPrepared ? 'style="opacity:.55; filter:saturate(.45);"' : ''}>
                <div class="bg-gradient-to-r from-orange-500 to-red-500 text-white px-4 py-3 flex justify-between items-center cursor-pointer" onclick="app.toggleTendina('${p.productId}', ${idx})">
                    <div>
                        <h3 class="text-lg font-bold">🍝 ${p.productName}</h3>
                        <p class="text-sm">${p.orders.length} ${p.orders.length === 1 ? 'ordine' : 'ordini'} · Totale: ${(() => {
                    const product = ProductsModule.getProductById(p.productId);
                    const firstItem = p.orders[0] ? OrdersModule.getOrderById(p.orders[0].orderId)?.items?.find(i => i.productId === p.productId) : null;
                    return Utils.formatProductQuantity(p.totalQty, product, firstItem);
                })()}</p>
                    </div>
                    <div class="flex items-center gap-3">
                        ${(() => {
                            const nNote = p.orders.filter(o => {
                                const od = OrdersModule.getOrderById(o.orderId);
                                const it = od && od.items.find(i => i.productId === p.productId);
                                return (it && (it.note || '').trim()) || (od && (od.notes || '').trim());
                            }).length;
                            return nNote ? `<span class="text-sm font-extrabold rounded-full px-3 py-1" style="background:#fff3c4; color:#5c3b00; white-space:nowrap;">📝 ${nNote}</span>` : '';
                        })()}
                        <span class="text-sm font-bold bg-white bg-opacity-30 rounded-full px-3 py-1">${p.orders.filter(o => {
                    const order = OrdersModule.getOrderById(o.orderId);
                    const item = order.items.find(i => i.productId === p.productId);
                    return item?.prepared;
                }).length}/${p.orders.length}</span>
                        <span class="text-2xl">▼</span>
                    </div>
                </div>
                
                <div id="prep-${idx}" class="p-4 hidden">
    <button onclick="app.markAllProduct('${p.productId}')" class="w-full bg-green-600 text-white px-4 py-3 rounded-lg hover:bg-green-700 mb-3 font-bold text-lg">
        ✓ Segna tutti come preparati
    </button>
    
    <!-- Desktop: Tabella (visibile solo su schermi medi+) -->
    <div class="hidden md:block">
        <table class="w-full text-sm">
           <thead class="bg-gray-100">
                <tr>
                    <th class="px-3 py-2 text-left">Ordine</th>
                    <th class="px-3 py-2 text-left">Cliente</th>
                    <th class="px-3 py-2 text-right">Quantità</th>
                    <th class="px-3 py-2 text-center">Vaschette / sacchetti</th>
                    <th class="px-3 py-2 text-center">Stato</th>
                    <th class="px-3 py-2 text-center">Azione</th>
                </tr>
            </thead>
            <tbody>
                ${p.orders.map(o => {
                    const order = OrdersModule.getOrderById(o.orderId);
                    const itemIdx = order.items.findIndex(i => i.productId === p.productId);
                    const item = order.items[itemIdx];
                    const isPrepared = item?.prepared;
                    const bagsData = app.getBagsData(o.orderId, p.productId);
                    const allBagsChecked = bagsData.total > 0 && bagsData.checked.every(c => c);

                    return `
                        <tr class="border-b ${isPrepared ? 'bg-green-50' : ''}">
                            <td class="px-3 py-2"><span class="bg-blue-600 text-white px-2 py-1 rounded text-xs">${o.orderNumber}</span></td>
                            <td class="px-3 py-2">${o.customerName}${this.orarioPrep(order) ? `<div class="text-xs text-gray-500">${this.orarioPrep(order)}</div>` : ''}</td>
                            <td class="px-3 py-2 text-right font-bold">${(() => {
                            const order = OrdersModule.getOrderById(o.orderId);
                            const item = order.items.find(i => i.productId === p.productId);
                            const product = ProductsModule.getProductById(p.productId);
                            return Utils.formatProductQuantity(o.quantity, product, item);
                        })()}</td>
                            <td class="px-3 py-2">
                                ${!isPrepared ? `
                                    <div class="flex flex-col gap-1 items-center">
                                        ${this.htmlVaschetteControllo(o.orderId, itemIdx, item)}
                                        <input type="number" min="0" max="20" value="${bagsData.total || ''}" 
                                            placeholder="N°"
                                            onchange="app.updateBagCount('${o.orderId}', '${p.productId}', this.value)"
                                            class="w-16 px-2 py-1 border rounded text-xs text-center">
                                        ${bagsData.total > 0 ? `
                                            <div class="flex gap-1 flex-wrap justify-center">
                                                ${bagsData.checked.map((checked, idx) => `
                                                    <label class="cursor-pointer">
                                                        <input type="checkbox" ${checked ? 'checked' : ''} 
                                                            onchange="app.toggleBag('${o.orderId}', '${p.productId}', ${idx})"
                                                            class="w-4 h-4">
                                                    </label>
                                                `).join('')}
                                            </div>
                                            <span class="text-xs ${allBagsChecked ? 'text-green-600 font-bold' : 'text-gray-600'}">
                                                ${bagsData.checked.filter(c => c).length}/${bagsData.total}
                                            </span>
                                        ` : ''}
                                    </div>
                                ` : '<span class="text-green-600 font-bold text-xs">✓</span>' + this.htmlVaschetteBadge(item)}
                            </td>
                            <td class="px-3 py-2 text-center">${isPrepared ? '<span class="text-green-600 font-bold">✓</span>' : '-'}</td>
                            <td class="px-3 py-2 text-center">
                                ${!isPrepared ? `
                                    <button onclick="app.markItemPrepared('${o.orderId}', ${itemIdx})" class="bg-blue-600 text-white px-3 py-1 rounded text-xs hover:bg-blue-700">Fatto</button>
                                ` : `
                                    <div class="flex flex-col gap-1 items-center">
                                        <span class="text-green-600 text-xs font-bold">✓ Completato</span>
                                        <button onclick="app.unmarkItemPrepared('${o.orderId}', ${itemIdx})" class="bg-orange-500 text-white px-2 py-1 rounded text-xs hover:bg-orange-600">↩️ Annulla</button>
                                    </div>
                                `}
                            </td>
                        </tr>
                        ${(() => {
                            const note = this.htmlNotaProdotto(item) + this.htmlNotaOrdine(order);
                            return note ? `<tr class="${isPrepared ? 'bg-green-50' : ''}"><td colspan="6" class="px-3 py-1">${note}</td></tr>` : '';
                        })()}
                    `;
                }).join('')}
                </tbody>
                </table>
                </div>
    
                <!-- Mobile: Card (visibile solo su schermi piccoli) -->
                <div class="block md:hidden space-y-3">
                    ${p.orders.map(o => {
                    const order = OrdersModule.getOrderById(o.orderId);
                    const itemIdx = order.items.findIndex(i => i.productId === p.productId);
                    const item = order.items[itemIdx];
                    const isPrepared = item?.prepared;

                    return `
                            <div class="border-2 rounded-lg p-3 ${isPrepared ? 'bg-green-50 border-green-300' : 'border-gray-300'}">
                                <div class="flex justify-between items-start mb-2 gap-2">
                                    <div class="min-w-0">
                                        <span class="bg-blue-600 text-white px-2 py-0.5 rounded-full text-xs font-bold">#${o.orderNumber}</span>
                                        <p class="font-bold text-lg leading-tight mt-1">${o.customerName}</p>
                                        ${this.orarioPrep(order) ? `<p class="text-sm font-medium" style="color:#563522;">${this.orarioPrep(order)}</p>` : ''}
                                    </div>
                                    <p class="text-2xl font-bold text-orange-600 whitespace-nowrap">${(() => {
                            const order = OrdersModule.getOrderById(o.orderId);
                            const item = order.items.find(i => i.productId === p.productId);
                            const product = ProductsModule.getProductById(p.productId);
                            return Utils.formatProductQuantity(o.quantity, product, item);
                        })()}</p>
                                </div>
                                
                                ${this.htmlNotaProdotto(item)}${this.htmlNotaOrdine(order)}
                                ${isPrepared ? this.htmlVaschetteBadge(item) : this.htmlVaschetteControllo(o.orderId, itemIdx, item)}
                                
                                ${isPrepared ? `
                                    <div class="space-y-2">
                                        <div class="bg-green-100 border-2 border-green-400 rounded-lg py-2 text-center">
                                            <span class="text-green-600 font-bold">✓ Completato</span>
                                        </div>
                                        <button onclick="app.unmarkItemPrepared('${o.orderId}', ${itemIdx})" 
                                                class="w-full bg-orange-500 text-white px-4 py-2 rounded-lg hover:bg-orange-600 font-bold text-sm">
                                            ↩️ Annulla preparazione
                                        </button>
                                    </div>
                                ` : `
                                    <button onclick="app.markItemPrepared('${o.orderId}', ${itemIdx})" 
                                            class="w-full bg-blue-600 text-white px-4 py-3 rounded-lg hover:bg-blue-700 font-bold text-lg">
                                        ✓ Fatto
                                    </button>
                                `}
                            </div>
                        `;
                }).join('')}
                </div>
            </div>
            </div>
            `;
        }).join('');

        // Ripristina tendine che erano aperte
        setTimeout(() => {
            products.forEach((p, idx) => {
                if (this.openPreparationItems.has(p.productId)) {
                    const element = document.getElementById(`prep-${idx}`);
                    if (element) {
                        element.classList.remove('hidden');
                    }
                }
            });
        }, 10);
    },

    markItemPrepared(orderId, itemIndex) {
        const order = OrdersModule.getOrderById(orderId);
        if (!order) return;

        // Blocca se data passata
        const today = Utils.today();
        if (order.deliveryDate && order.deliveryDate < today) {
            Utils.showToast("⛔ Non puoi preparare ordini con data passata", "error");
            return;
        }

        OrdersModule.markItemPrepared(orderId, itemIndex);
        this.ricaricaPreparazione();
        this.loadDashboard();
    },

    unmarkItemPrepared(orderId, itemIndex) {
        const order = OrdersModule.getOrderById(orderId);
        if (!order) return;

        if (confirm("Annullare la preparazione di questo prodotto?")) {
            const item = order.items[itemIndex];

            // Rimuovi preparazione
            OrdersModule.unmarkItemPrepared(orderId, itemIndex);

            // Reset sacchetti
            if (item?.productId) {
                const key = `bags_${orderId}_${item.productId}`;
                localStorage.removeItem(key);
            }

            this.ricaricaPreparazione();
            this.loadDashboard();
            Utils.showToast("✅ Preparazione annullata", "success");
        }
    },

    // "Segna tutti come preparati": prima chiede conferma, mostrando i clienti
    markAllProduct(productId) {
        const date = document.getElementById('prep-date').value;
        const today = Utils.today();
        if (date && date < today) {
            Utils.showToast("⛔ Non puoi preparare ordini con data passata", "error");
            return;
        }

        if (!date) {
            Utils.showToast("Scegli un giorno (Oggi o Domani) per segnare tutti", "warning");
            return;
        }

        const prodotto = ProductsModule.getProductById(productId);
        const daFare = OrdersModule.getOrdersByDeliveryDate(date).filter(o =>
            (o.status === 'pending' || o.status === 'in_preparation' || o.status === 'confirmed') &&
            o.items.some(i => i.productId === productId && !i.prepared));

        if (daFare.length === 0) {
            Utils.showToast("✅ Sono già tutti preparati", "info");
            return;
        }

        const esc = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        const nomi = daFare.map(o => esc(CustomersModule.getFullName(o.customerId))).join(', ');
        const vecchia = document.getElementById('prep-conferma-overlay');
        if (vecchia) vecchia.remove();
        const div = document.createElement('div');
        div.id = 'prep-conferma-overlay';
        div.innerHTML = `
        <div class="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4" onclick="document.getElementById('prep-conferma-overlay').remove()">
            <div class="rounded-lg p-5 max-w-md w-full" style="background:#f9dcb1;" onclick="event.stopPropagation()">
                <h3 class="font-bold text-lg mb-1" style="color:#563522;">Segnare tutto come preparato?</h3>
                <p class="text-sm mb-1 font-bold" style="color:#563522;">🍝 ${esc(prodotto ? prodotto.name : 'Prodotto')} · ${daFare.length} ${daFare.length === 1 ? 'ordine' : 'ordini'}</p>
                <p class="text-sm mb-4" style="color:#563522;">${nomi}</p>
                <div class="grid grid-cols-2 gap-2">
                    <button type="button" onclick="document.getElementById('prep-conferma-overlay').remove()" class="py-3 rounded-lg font-bold bg-white" style="color:#563522;">Annulla</button>
                    <button type="button" onclick="app.eseguiMarkAllProduct('${productId}')" class="py-3 rounded-lg font-bold text-white bg-green-600">✓ Sì, tutti fatti</button>
                </div>
            </div>
        </div>`;
        document.body.appendChild(div);
    },

    eseguiMarkAllProduct(productId) {
        const finestra = document.getElementById('prep-conferma-overlay');
        if (finestra) finestra.remove();
        const date = document.getElementById('prep-date').value;

        // Blocca se data passata
        const today = Utils.today();
        if (date && date < today) {
            Utils.showToast("⛔ Non puoi preparare ordini con data passata", "error");
            return;
        }

        const marked = OrdersModule.markAllItemsOfProductPrepared(productId, date);
        Utils.showToast(`✅ ${marked} item preparati`, "success");
        this.loadPreparation();
    },

    // Gestione sacchetti preparazione
    getBagsData(orderId, productId) {
        const key = `bags_${orderId}_${productId}`;
        const data = localStorage.getItem(key);
        return data ? JSON.parse(data) : { total: 0, checked: [] };
    },

    saveBagsData(orderId, productId, data) {
        const key = `bags_${orderId}_${productId}`;
        localStorage.setItem(key, JSON.stringify(data));
    },

    updateBagCount(orderId, productId, count) {
        const data = this.getBagsData(orderId, productId);
        data.total = parseInt(count) || 0;
        data.checked = new Array(data.total).fill(false);
        this.saveBagsData(orderId, productId, data);
        this.loadPreparation();
    },

    toggleBag(orderId, productId, bagIndex) {
        const data = this.getBagsData(orderId, productId);
        if (bagIndex < data.checked.length) {
            data.checked[bagIndex] = !data.checked[bagIndex];
            this.saveBagsData(orderId, productId, data);

            // Se tutti i sacchetti sono spuntati, segna come preparato
            if (data.total > 0 && data.checked.every(c => c)) {
                const order = OrdersModule.getOrderById(orderId);
                const itemIdx = order.items.findIndex(i => i.productId === productId);
                if (itemIdx !== -1) {
                    this.markItemPrepared(orderId, itemIdx);
                }
            } else {
                this.loadPreparation();
            }
        }
    },

    // Riempie la tendina "Anno" con gli anni in cui ci sono ordini (prima restava vuota)
    popolaAnni(idSelect) {
        const sel = document.getElementById(idSelect);
        if (!sel) return;
        const anni = new Set([String(new Date().getFullYear())]);
        OrdersModule.lista().forEach(o => { if (o.deliveryDate) anni.add(o.deliveryDate.slice(0, 4)); });
        const scelto = sel.value;
        sel.innerHTML = '<option value="">Tutti gli anni</option>' +
            [...anni].sort().map(y => `<option value="${y}">${y}</option>`).join('');
        sel.value = scelto;
    },

    applyPrepFilters() {
        const monthFilter = document.getElementById('prep-month-filter').value;
        const yearFilter = document.getElementById('prep-year-filter').value;

        if (monthFilter) {
            document.getElementById('prep-date').value = '';
            // Carica tutti ordini del mese
            const orders = OrdersModule.getAllOrders('recent').filter(o =>
                o.deliveryDate && o.deliveryDate.startsWith(monthFilter) &&
                o.status !== 'delivered' && o.status !== 'cancelled'
            );
            this.displayPreparationMultiDate(orders);
        } else if (yearFilter) {
            document.getElementById('prep-date').value = '';
            const orders = OrdersModule.getAllOrders('recent').filter(o =>
                o.deliveryDate && o.deliveryDate.startsWith(yearFilter) &&
                o.status !== 'delivered' && o.status !== 'cancelled'
            );
            this.displayPreparationMultiDate(orders);
        } else {
            // Mese e anno svuotati: torna alla data singola (oggi se vuota)
            const dataEl = document.getElementById('prep-date');
            if (!dataEl.value) dataEl.value = Utils.today();
            this.loadPreparation();
        }
    },

    clearPrepFilters() {
        document.getElementById('prep-date').value = '';
        document.getElementById('prep-month-filter').value = '';
        document.getElementById('prep-year-filter').value = '';
        document.getElementById('prep-date').value = Utils.today();
        this.loadPreparation();
    },

    displayPreparationMultiDate(orders) {
        // Raggruppa per prodotto (come loadPreparation)
        const byProduct = {};
        orders.forEach(order => {
            order.items.forEach(item => {
                const product = ProductsModule.getProductById(item.productId);
                if (!product) return;

                if (!byProduct[item.productId]) {
                    byProduct[item.productId] = {
                        productId: item.productId,
                        productName: product.name,
                        totalQty: 0,
                        orders: []
                    };
                }

                byProduct[item.productId].totalQty += item.quantity;
                byProduct[item.productId].orders.push({
                    orderId: order.id,
                    orderNumber: order.orderNumber,
                    customerId: order.customerId,
                    customerName: CustomersModule.getFullName(order.customerId),
                    quantity: item.quantity
                });
            });
        });

        this.prepOrdiniCorrenti = orders;
        this.renderPreparazione(Object.values(byProduct));
    },

    applyModFilters() {
        const monthFilter = document.getElementById('mod-month-filter').value;
        const yearFilter = document.getElementById('mod-year-filter').value;

        let orders = OrdersModule.lista().filter(o => o.modifications);

        if (monthFilter) {
            document.getElementById('mod-date-filter').value = '';
            orders = orders.filter(o => o.deliveryDate && o.deliveryDate.startsWith(monthFilter));
        } else if (yearFilter) {
            document.getElementById('mod-date-filter').value = '';
            orders = orders.filter(o => o.deliveryDate && o.deliveryDate.startsWith(yearFilter));
        } else {
            this.loadModifications();
            return;
        }

        this.displayModifications(orders);
    },

    clearModFilters() {
        document.getElementById('mod-date-filter').value = '';
        document.getElementById('mod-month-filter').value = '';
        document.getElementById('mod-year-filter').value = '';
        document.getElementById('mod-date-filter').value = this.getTomorrowDate();
        this.loadModifications();
    },

    loadModifications() {
        this.popolaAnni('mod-year-filter');
        const date = document.getElementById('mod-date-filter').value;
        const orders = OrdersModule.getOrdersWithModifications(date || null);
        this.displayModifications(orders);
    },

    displayModifications(orders) {
        const container = document.getElementById('modifications-list');
        if (!container) return;

        if (orders.length === 0) {
            container.innerHTML = '<p class="text-center text-gray-500 py-8">Nessuna modifica da effettuare</p>';
            return;
        }

        container.innerHTML = orders.map(o => {
            const customer = CustomersModule.getCustomerById(o.customerId);
            const customerName = customer ? `${customer.firstName} ${customer.lastName}` : 'N/A';

            const toAddCount = o.modifications.toAdd.filter(m => !m.completed).length;
            const toRemoveCount = o.modifications.toRemove.filter(m => !m.completed).length;

            return `
            <div class="bg-white rounded-lg shadow-lg overflow-hidden">
                <div class="bg-orange-500 text-white p-4 flex justify-between items-center">
                    <div>
                        <h3 class="font-bold text-lg">Ordine #${o.orderNumber || o.id.slice(-6)}</h3>
                        <p class="text-sm">${customerName}</p>
                    </div>
                    <span class="bg-white text-orange-600 px-3 py-1 rounded-full font-bold">${toAddCount + toRemoveCount} modifiche</span>
                </div>
                
                <div class="p-4">
                    ${o.modifications.toAdd.length > 0 ? `
                        <div class="mb-4">
                            <div class="bg-orange-100 border-l-4 border-orange-500 p-3 mb-2">
                                <h4 class="font-bold text-orange-700">➕ DA AGGIUNGERE</h4>
                            </div>
                            ${o.modifications.toAdd.map((item, idx) => {
                const product = ProductsModule.getProductById(item.productId);
                return `
                                    <div class="flex justify-between items-center p-2 border-b ${item.completed ? 'opacity-50 line-through' : ''}">
                                        <span>${product?.name || 'N/A'} - ${item.quantity} kg</span>
                                        ${!item.completed ? `
                                            <button onclick="app.completeModification('${o.id}', 'add', ${idx})" class="bg-orange-600 text-white px-3 py-1 rounded text-sm">✓ Aggiunto</button>
                                        ` : '<span class="text-green-600">✓</span>'}
                                    </div>
                                `;
            }).join('')}
                        </div>
                    ` : ''}
                    
                    ${o.modifications.toRemove.length > 0 ? `
                        <div>
                            <div class="bg-red-100 border-l-4 border-red-500 p-3 mb-2">
                                <h4 class="font-bold text-red-700">➖ DA RIMUOVERE</h4>
                            </div>
                            ${o.modifications.toRemove.map((item, idx) => {
                const product = ProductsModule.getProductById(item.productId);
                return `
                                    <div class="flex justify-between items-center p-2 border-b ${item.completed ? 'opacity-50 line-through' : ''}">
                                        <span>${product?.name || 'N/A'} - ${item.quantity} kg</span>
                                        ${!item.completed ? `
                                            <button onclick="app.completeModification('${o.id}', 'remove', ${idx})" class="bg-red-600 text-white px-3 py-1 rounded text-sm">✓ Rimosso</button>
                                        ` : '<span class="text-green-600">✓</span>'}
                                    </div>
                                `;
            }).join('')}
                        </div>
                    ` : ''}
                </div>
            </div>
        `;
        }).join('');
    },

    completeModification(orderId, type, index) {
        const order = OrdersModule.getOrderById(orderId);

        // Marca item come preparato quando completi modifica
        if (type === 'add' && order.modifications) {
            const modItem = order.modifications.toAdd[index];
            const orderItem = order.items.find(i => i.productId === modItem.productId);
            if (orderItem) {
                OrdersModule.impostaPreparato(order, orderItem, true);
            }
        }

        OrdersModule.markModificationComplete(orderId, type, index);
        this.loadModifications();
        this.loadOrders();
    },

    displayOrders(orders) {
        const container = document.getElementById('orders-list');
        this.ultimiOrdiniMostrati = orders;

        if (!orders || orders.length === 0) {
            container.innerHTML = '<p class="text-center text-gray-500 py-8">Nessun ordine trovato</p>';
            return;
        }

        // Le tre fasi: Da preparare → Da assemblare → Pronto (poi Consegnato)
        const statusColors = {
            prepare: 'bg-blue-100 text-blue-800',
            assemble: 'bg-amber-100 text-amber-800',
            ready: 'bg-green-100 text-green-800',
            delivered: 'bg-gray-100 text-gray-800',
            cancelled: 'bg-red-100 text-red-800'
        };

        const statusNames = {
            prepare: 'Da preparare',
            assemble: 'Da assemblare',
            ready: 'Pronto',
            delivered: 'Consegnato',
            cancelled: 'Annullato'
        };

        // Raggruppa per data
        const byDate = {};
        orders.forEach(o => {
            const date = o.deliveryDate || 'no-date';
            if (!byDate[date]) {
                byDate[date] = [];
            }
            byDate[date].push(o);
        });

        // Ordina le date
        const sortedDates = Object.keys(byDate).sort((a, b) => {
            if (a === 'no-date') return 1;
            if (b === 'no-date') return -1;
            return a.localeCompare(b);
        });

        const today = Utils.today();

        container.innerHTML = sortedDates.map((date, dateIdx) => {
            const dateOrders = byDate[date];

            // Calcola totale fatturato giornata
            const dailyTotal = dateOrders.reduce((sum, o) => sum + (o.totalAmount || 0), 0);

            // Determina colore intestazione
            let headerColor = 'bg-gray-500';
            let headerIcon = '📅';
            let dateLabel = 'Senza data di consegna';

            if (date !== 'no-date') {
                dateLabel = Utils.formatDateWithDay(date);
                if (date === today) {
                    headerColor = 'bg-red-500';
                    headerIcon = '🔥';
                } else if (date > today) {
                    headerColor = 'bg-blue-500';
                }
            }

            // Verifica se questa giornata è aperta
            const isOpen = this.openOrderDays.has(date);

            return `
            <div class="mb-6">
                <!-- Intestazione giornata cliccabile -->
                <div class="${headerColor} text-white p-4 rounded-lg shadow-lg mb-3 cursor-pointer hover:opacity-90 transition"
                     onclick="app.toggleOrderDay('${date}')">
                    <div class="flex justify-between items-center">
                        <div>
                            <h3 class="text-xl font-bold">${headerIcon} ${dateLabel}</h3>
                            <p class="text-sm opacity-90">${dateOrders.length} ordini • Totale: ${Utils.formatPrice(dailyTotal)}</p>
                        </div>
                        <span class="text-3xl transform transition-transform ${isOpen ? '' : 'rotate-180'}">▼</span>
                    </div>
                </div>

                <!-- Ordini della giornata -->
                <div id="day-${dateIdx}" class="space-y-3 ${isOpen ? '' : 'hidden'}">
                    ${dateOrders.map(o => {
                const customer = CustomersModule.getCustomerById(o.customerId);
                const customerName = customer ? CustomersModule.getFullName(o.customerId) : 'Cliente non trovato';

                return `
                            <div class="bg-white p-4 rounded-lg shadow cursor-pointer hover:shadow-lg transition" onclick="app.viewOrderDetails('${o.id}')">
                                <div class="flex justify-between items-start mb-2">
                                    <div class="flex-1 min-w-0 mr-3">
                                        <h3 class="font-bold text-lg break-words">
                                            <span class="text-2xl font-extrabold" style="color:#563522;">#${o.orderNumber || 'N/A'}</span> ${customerName}
                                        </h3>
                                        <div class="flex flex-wrap gap-1 my-1">
                                            ${o.modifications ? '<span class="bg-orange-500 text-white px-2 py-1 rounded-full text-xs">⚠️ Da modificare</span>' : ''}
                                            ${o.deliveryDate && o.deliveryDate < today && o.status !== 'delivered' ? '<span class="bg-red-500 text-white px-2 py-1 rounded-full text-xs">📅 Data passata</span>' : ''}
                                            ${o.deposit > 0 ? `<span class="${o.depositPaid ? 'bg-green-500' : 'bg-yellow-500'} text-white px-2 py-1 rounded-full text-xs whitespace-nowrap">💰 Acconto ${Utils.formatPrice(o.deposit)} ${o.depositPaid ? 'ricevuto' : 'da ricevere'}</span>` : ''}
                                        </div>
                                        <p class="text-sm text-gray-600 mb-2">${o.items.length} prodotti ${o.deliveryTime ? '• Ore: ' + o.deliveryTime : (o.deliveryPeriod ? '• ' + (o.deliveryPeriod === 'mattina' ? '🌅 Mattina' : '🌇 Pomeriggio') : '')}</p>
                                        
                                        <!-- Lista Prodotti -->
                                        <div class="bg-gray-50 rounded p-3 mb-2">
                                            <div class="text-sm text-gray-700 space-y-1.5">
                                                ${o.items.slice(0, 3).map(item => {
                    const product = ProductsModule.getProductById(item.productId);
                    const bagsData = app.getBagsData(o.id, item.productId);
                    const bagsInfo = bagsData.total > 0 ? ` <span class="text-blue-600">(${bagsData.total} sacch.)</span>` : '';
                    return `<div>
                                                        <div class="flex items-center">
                                                            <span class="w-2 h-2 bg-blue-500 rounded-full mr-2"></span>
                                                            <span><strong>${product?.name || 'Prodotto'}</strong> - ${Utils.formatProductQuantity(item.quantity, product, item)}${bagsInfo}</span>
                                                        </div>
                                                        ${item.vaschette ? '<div class="ml-4">' + this.htmlVaschetteBadge(item) + '</div>' : ''}
                                                        ${(item.note || '').trim() ? `<div class="font-semibold text-sm rounded px-2 py-1 mt-1 ml-4" style="background:#fff3c4; color:#5c3b00;">📝 ${this._escProd(item.note.trim())}</div>` : ''}
                                                    </div>`;
                }).join('')}
                                                ${o.items.length > 3 ? `<div class="text-gray-500 italic text-center mt-2">...e altri ${o.items.length - 3} prodotti</div>` : ''}
                                            </div>
                                        </div>
                                        
                                        
                                        ${this.htmlNotaOrdine(o)}

                                        <p class="text-xs text-gray-500 mt-2">Creato: ${Utils.formatDateTime(o.createdAt)}</p>
                                    </div>
                                    <div class="text-right">
                                        <p class="text-2xl font-bold text-blue-600">${Utils.formatPrice(o.totalAmount)}</p>
                                        ${o.deposit > 0 && !o.depositPaid ? `<p class="text-sm text-orange-600 font-medium">Residuo: ${Utils.formatPrice(o.totalAmount - o.deposit)}</p>` : ''}
                                        <span class="text-xs px-2 py-1 rounded font-bold ${statusColors[OrdersModule.fase(o)]}">${statusNames[OrdersModule.fase(o)]}</span>
                                    </div>
                                </div>
                            
                                <div class="flex gap-2 mt-3">
                                    ${OrdersModule.fase(o) === 'prepare' ? `<button onclick="event.stopPropagation(); app.vaiAssemblaggio('${o.id}')" class="text-sm px-4 py-2 bg-blue-600 text-white rounded hover:bg-blue-700 font-bold">🍝 Prepara</button>` : ''}
                                    ${OrdersModule.fase(o) === 'assemble' ? `<button onclick="event.stopPropagation(); app.vaiAssemblaggio('${o.id}')" class="text-sm px-4 py-2 bg-amber-500 text-white rounded hover:bg-amber-600 font-bold">📦 Assembla</button>` : ''}

                                    ${o.status === 'ready' ? `<button onclick="event.stopPropagation(); app.consegnaOrdine('${o.id}')" class="text-sm px-4 py-2 bg-gray-600 text-white rounded hover:bg-gray-700">✓ Consegnato</button>` : ''}

                                    ${o.status !== 'ready' && o.status !== 'delivered' && o.status !== 'cancelled' ? `<button onclick="event.stopPropagation(); app.consegnaOrdine('${o.id}')" class="text-xs px-3 py-1 bg-gray-100 text-gray-700 border border-gray-300 rounded hover:bg-gray-200">✓ Consegnato</button>` : ''}
                                    
                                    ${o.status === 'delivered' ? `<button onclick="event.stopPropagation(); app.undoDelivery('${o.id}')" class="text-xs px-3 py-1 bg-orange-600 text-white rounded hover:bg-orange-700">↩️ Annulla consegna</button>` : ''}
                                    
                                    ${o.status !== 'delivered' ? `<button onclick="event.stopPropagation(); app.editOrder('${o.id}')" class="text-xs px-3 py-1 bg-gray-200 rounded hover:bg-gray-300">✏️ Modifica</button>` : ''}
                                    
                                    <button onclick="event.stopPropagation(); app.deleteOrder('${o.id}')" class="text-red-600 text-sm ml-auto hover:text-red-800">🗑️</button>
                                </div>
                            </div>
                        `;
            }).join('')}
                </div>
            </div>
        `;
        }).join('');
    },

    // ==========================================
    // FILTRI ORDINI: un'unica regola per tutta la schermata
    // Stato: 'active' (da fare, predefinito), 'pending', 'in_preparation',
    //        'ready', 'delivered', 'all'
    // Poi si applicano cliente e periodo (dal / al)
    // ==========================================

    // Data di oggi nel fuso orario locale (formato AAAA-MM-GG)
    dataLocale(d = new Date()) {
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    },

    toggleOrderDay(date) {
        if (this.openOrderDays.has(date)) {
            this.openOrderDays.delete(date);
        } else {
            this.openOrderDays.add(date);
        }
        // Ridisegna esattamente l'elenco che si sta guardando, senza cambiare filtri
        if (this.ultimiOrdiniMostrati) {
            this.displayOrders(this.ultimiOrdiniMostrati);
        } else {
            this.loadOrders();
        }
    },

    filterOrders(status) {
        // Toccare di nuovo lo stesso riquadro riporta a "tutti gli ordini da fare"
        if (this.currentOrderFilter === status && status !== 'active') status = 'active';
        this.currentOrderFilter = status;
        this.applyOrderFilters();
    },

    // Evidenzia il pulsante del periodo (Oggi, Domani, Settimana, Mese, Tutti) in base alle date impostate
    evidenziaPeriodo() {
        const box = document.getElementById('order-period-chips');
        if (!box) return;
        const da = document.getElementById('order-date-from').value;
        const a = document.getElementById('order-date-to').value;
        const oggi = new Date();
        const giorno = d => this.dataLocale(d);
        const domani = new Date(oggi.getFullYear(), oggi.getMonth(), oggi.getDate() + 1);
        const lunedi = new Date(oggi.getFullYear(), oggi.getMonth(), oggi.getDate() - ((oggi.getDay() + 6) % 7));
        const domenica = new Date(lunedi.getFullYear(), lunedi.getMonth(), lunedi.getDate() + 6);
        const mese1 = new Date(oggi.getFullYear(), oggi.getMonth(), 1);
        const mese2 = new Date(oggi.getFullYear(), oggi.getMonth() + 1, 0);
        let attivo = '';
        if (!da && !a) attivo = 'all';
        else if (da === giorno(oggi) && a === da) attivo = 'today';
        else if (da === giorno(domani) && a === da) attivo = 'tomorrow';
        else if (da === giorno(lunedi) && a === giorno(domenica)) attivo = 'week';
        else if (da === giorno(mese1) && a === giorno(mese2)) attivo = 'month';
        box.querySelectorAll('button[data-periodo]').forEach(b => {
            const on = b.dataset.periodo === attivo;
            b.style.background = on ? '#563522' : '#f6e0bb';
            b.style.color = on ? '#fff' : '#563522';
        });
    },

    setOrderPeriod(tipo) {
        const oggi = new Date();
        let da = '';
        let a = '';

        if (tipo === 'today') {
            da = a = this.dataLocale(oggi);
        } else if (tipo === 'tomorrow') {
            const domani = new Date(oggi.getFullYear(), oggi.getMonth(), oggi.getDate() + 1);
            da = a = this.dataLocale(domani);
        } else if (tipo === 'week') {
            const giorniDaLunedi = (oggi.getDay() + 6) % 7;
            const lunedi = new Date(oggi.getFullYear(), oggi.getMonth(), oggi.getDate() - giorniDaLunedi);
            const domenica = new Date(lunedi.getFullYear(), lunedi.getMonth(), lunedi.getDate() + 6);
            da = this.dataLocale(lunedi);
            a = this.dataLocale(domenica);
        } else if (tipo === 'month') {
            da = this.dataLocale(new Date(oggi.getFullYear(), oggi.getMonth(), 1));
            a = this.dataLocale(new Date(oggi.getFullYear(), oggi.getMonth() + 1, 0));
        }

        document.getElementById('order-date-from').value = da;
        document.getElementById('order-date-to').value = a;
        this.applyOrderFilters();
    },

    applyOrderFilters() {
        const stato = this.currentOrderFilter || 'active';
        const cliente = (document.getElementById('order-customer-filter').value || '').toLowerCase().trim();
        let da = document.getElementById('order-date-from').value;
        let a = document.getElementById('order-date-to').value;

        // Se le date sono invertite, le scambia
        if (da && a && da > a) {
            [da, a] = [a, da];
        }

        let orders = OrdersModule.getAllOrders('delivery_with_order_number');

        // 1. Stato
        if (stato === 'active') {
            orders = orders.filter(o => o.status !== 'delivered' && o.status !== 'cancelled');
        } else if (stato === 'pending') {
            orders = orders.filter(o => OrdersModule.fase(o) === 'prepare');
        } else if (stato === 'in_preparation') {
            orders = orders.filter(o => OrdersModule.fase(o) === 'assemble');
        } else if (stato !== 'all') {
            orders = orders.filter(o => o.status === stato);
        }

        // 2. Cliente: nome e cognome in qualsiasi ordine, oppure telefono, oppure numero ordine
        if (cliente) {
            const soloNumero = cliente.startsWith('#');
            const parole = cliente.replace('#', '').split(/\s+/).filter(Boolean);
            orders = orders.filter(o => {
                if (soloNumero) return String(o.orderNumber || '').toLowerCase() === parole[0];
                const customer = CustomersModule.getCustomerById(o.customerId);
                const testo = customer
                    ? `${customer.firstName || ''} ${customer.lastName || ''} ${customer.phone || ''}`.toLowerCase()
                    : '';
                const numero = String(o.orderNumber || '').toLowerCase();
                return parole.every(p => testo.includes(p)) || (parole.length === 1 && numero === parole[0]);
            });
        }

        // 3. Periodo di consegna
        if (da) {
            orders = orders.filter(o => o.deliveryDate && o.deliveryDate >= da);
        }
        if (a) {
            orders = orders.filter(o => o.deliveryDate && o.deliveryDate <= a);
        }

        this.displayOrders(orders);
        this.updateFilterButtons();
        this.evidenziaPeriodo();
        this.updateOrdersFilterSummary(orders.length, stato, cliente, da, a);
    },

    // Riga di riepilogo sotto i filtri: dice sempre cosa si sta guardando
    updateOrdersFilterSummary(totale, stato, cliente, da, a) {
        const el = document.getElementById('orders-filter-summary');
        if (!el) return;

        const nomiStato = {
            active: 'Da fare',
            pending: 'Da preparare',
            in_preparation: 'Da assemblare',
            ready: 'Pronti',
            delivered: 'Consegnati',
            all: 'Tutti'
        };

        const parti = [`${totale} ${totale === 1 ? 'ordine' : 'ordini'}`, `Stato: ${nomiStato[stato] || stato}`];
        if (cliente) parti.push(`Cliente: ${cliente}`);
        if (da && a) parti.push(`Consegna dal ${Utils.formatDate(da)} al ${Utils.formatDate(a)}`);
        else if (da) parti.push(`Consegna dal ${Utils.formatDate(da)}`);
        else if (a) parti.push(`Consegna fino al ${Utils.formatDate(a)}`);

        el.textContent = parti.join(' · ');
    },

    clearOrderFilters() {
        document.getElementById('order-customer-filter').value = '';
        document.getElementById('order-date-from').value = '';
        document.getElementById('order-date-to').value = '';
        this.currentOrderFilter = 'active';
        this.applyOrderFilters();
    },

    // Mantenuta per compatibilità: mostra tutti gli ordini senza altri filtri
    showAllOrders() {
        document.getElementById('order-customer-filter').value = '';
        document.getElementById('order-date-from').value = '';
        document.getElementById('order-date-to').value = '';
        this.currentOrderFilter = 'all';
        this.applyOrderFilters();
    },

    updateFilterButtons() {
        const filters = ['active', 'pending', 'in_preparation', 'ready', 'delivered', 'all'];
        const attivo = this.currentOrderFilter || 'active';

        filters.forEach(filter => {
            const btn = document.getElementById(`filter-${filter}`);
            if (!btn) return;

            btn.classList.remove('ring-4', 'ring-blue-500', 'ring-offset-2');

            if (attivo === filter) {
                btn.classList.add('ring-4', 'ring-blue-500', 'ring-offset-2');
            }
        });
    },

    // ==========================================
    // VENDITE PER PRODOTTO E PERIODO
    // ==========================================

    venditeSelezionati: new Set(),
    venditeCategoria: '',

    // Prepara l'elenco prodotti (chiamata quando si apre la pagina ordini)
    populateProductFilter() {
        const box = document.getElementById('vendite-prodotti');
        if (!box) return;

        // Se il periodo è vuoto propone il mese in corso
        const da = document.getElementById('product-filter-start');
        const a = document.getElementById('product-filter-end');
        if (da && a && !da.value && !a.value) this.setVenditePeriodo('month', true);

        const categorie = [...new Set(ProductsModule.getAllProducts().map(p => p.category || 'Altro'))].sort();
        const catBox = document.getElementById('vendite-categorie');
        if (catBox) {
            catBox.innerHTML = ['', ...categorie].map(c =>
                `<button onclick="app.setVenditeCategoria(${JSON.stringify(c).replace(/"/g, '&quot;')})"
                    class="px-3 py-1 rounded-full text-sm font-bold ${this.venditeCategoria === c ? 'bg-purple-600 text-white' : 'bg-purple-100 text-purple-800'}">${c ? Utils.escapeHtml ? Utils.escapeHtml(c) : c : 'Tutte le categorie'}</button>`
            ).join('');
        }
        this.filtraListaVendite();
    },

    setVenditeCategoria(c) {
        this.venditeCategoria = c;
        this.populateProductFilter();
    },

    // Disegna l'elenco con le caselline, tenendo conto di ricerca e categoria
    filtraListaVendite() {
        const box = document.getElementById('vendite-prodotti');
        if (!box) return;
        const q = (document.getElementById('vendite-cerca').value || '').toLowerCase().trim();
        const prodotti = ProductsModule.getAllProducts().filter(p =>
            (!this.venditeCategoria || (p.category || 'Altro') === this.venditeCategoria) &&
            (!q || (p.name || '').toLowerCase().includes(q)));

        if (!prodotti.length) {
            box.innerHTML = '<p class="text-sm text-gray-500 p-2">Nessun prodotto trovato</p>';
        } else {
            box.innerHTML = prodotti.map(p =>
                `<label class="flex items-center gap-2 px-2 py-1 rounded hover:bg-gray-50 cursor-pointer text-sm">
                    <input type="checkbox" ${this.venditeSelezionati.has(p.id) ? 'checked' : ''}
                        onchange="app.toggleProdottoVendite('${p.id}', this.checked)">
                    <span>${(p.name || '').replace(/</g, '&lt;')}</span>
                </label>`).join('');
        }
        this.mostraNumeroSelezionati();
    },

    mostraNumeroSelezionati() {
        const n = this.venditeSelezionati.size;
        const btn = document.querySelector('#vendite-box button[onclick="app.selezionaProdottiVendite(\'nessuno\')"]');
        if (btn) btn.textContent = n ? `Deseleziona tutti (${n} scelti)` : 'Deseleziona tutti';
    },

    toggleProdottoVendite(id, attivo) {
        if (attivo) this.venditeSelezionati.add(id); else this.venditeSelezionati.delete(id);
        this.mostraNumeroSelezionati();
        this.calcolaVendite();
    },

    selezionaProdottiVendite(cosa) {
        if (cosa === 'nessuno') {
            this.venditeSelezionati.clear();
        } else {
            const q = (document.getElementById('vendite-cerca').value || '').toLowerCase().trim();
            ProductsModule.getAllProducts().forEach(p => {
                if ((!this.venditeCategoria || (p.category || 'Altro') === this.venditeCategoria) &&
                    (!q || (p.name || '').toLowerCase().includes(q))) {
                    this.venditeSelezionati.add(p.id);
                }
            });
        }
        this.filtraListaVendite();
        this.calcolaVendite();
    },

    setVenditePeriodo(tipo, silenzioso = false) {
        const oggi = new Date();
        const y = oggi.getFullYear(), m = oggi.getMonth(), d = oggi.getDate();
        const lunedi = d - ((oggi.getDay() + 6) % 7);
        let da, a;
        if (tipo === 'today') { da = a = new Date(y, m, d); }
        else if (tipo === 'week') { da = new Date(y, m, lunedi); a = new Date(y, m, lunedi + 6); }
        else if (tipo === 'lastweek') { da = new Date(y, m, lunedi - 7); a = new Date(y, m, lunedi - 1); }
        else if (tipo === 'month') { da = new Date(y, m, 1); a = new Date(y, m + 1, 0); }
        else if (tipo === 'lastmonth') { da = new Date(y, m - 1, 1); a = new Date(y, m, 0); }
        else { da = new Date(y, m, d - 29); a = new Date(y, m, d); }

        document.getElementById('product-filter-start').value = this.dataLocale(da);
        document.getElementById('product-filter-end').value = this.dataLocale(a);
        if (!silenzioso) this.calcolaVendite();
    },

    // Calcola le vendite. Con "mostraErrori" avvisa se manca qualcosa.
    calcolaVendite(mostraErrori = false) {
        let da = document.getElementById('product-filter-start').value;
        let a = document.getElementById('product-filter-end').value;
        const resultDiv = document.getElementById('product-filter-result');

        if (!da && !a) {
            if (mostraErrori) Utils.showToast("⚠️ Scegli il periodo (Dal / Al)", "error");
            return;
        }
        // Se ne manca uno, vale solo quel giorno
        if (!da) da = a;
        if (!a) a = da;
        if (da > a) [da, a] = [a, da];

        const stato = document.getElementById('vendite-stato').value;
        const scelti = this.venditeSelezionati;

        const ordini = OrdersModule.lista().filter(o => {
            if (!o.deliveryDate || o.deliveryDate < da || o.deliveryDate > a) return false;
            if (o.status === OrdersModule.ORDER_STATUS.CANCELLED) return false;
            if (stato === 'delivered') return o.status === OrdersModule.ORDER_STATUS.DELIVERED;
            if (stato === 'aperti') return o.status !== OrdersModule.ORDER_STATUS.DELIVERED;
            return true;
        });

        // Somma per prodotto (kg e pezzi tenuti separati, mai mescolati)
        const per = {};
        const ordiniCoinvolti = new Set();
        ordini.forEach(o => {
            (o.items || []).forEach(it => {
                if (scelti.size && !scelti.has(it.productId)) return;
                const prod = ProductsModule.getProductById(it.productId);
                const r = per[it.productId] || (per[it.productId] = {
                    id: it.productId, nome: prod ? prod.name : '(prodotto eliminato)',
                    prod, kg: 0, pz: 0, ordini: new Set(), incasso: 0
                });
                const q = parseFloat(it.quantity) || 0;
                const unita = it.unit || (prod && prod.unit) || 'pz';
                if (unita === 'kg') r.kg += q; else r.pz += q;
                r.ordini.add(o.id);
                r.incasso += q * (parseFloat(it.price) || 0);
                ordiniCoinvolti.add(o.id);
            });
        });

        // Prodotti scelti ma mai venduti: compaiono con zero, così si vede
        scelti.forEach(id => {
            if (!per[id]) {
                const prod = ProductsModule.getProductById(id);
                per[id] = { id, nome: prod ? prod.name : '(prodotto eliminato)', prod, kg: 0, pz: 0, ordini: new Set(), incasso: 0 };
            }
        });

        const righe = Object.values(per).sort((x, y) => (y.kg + y.pz) - (x.kg + x.pz) || x.nome.localeCompare(y.nome));
        const testoQta = r => {
            const parti = [];
            const media = r.prod && parseFloat(r.prod.averageWeight);
            if (r.kg) {
                parti.push(media > 0
                    ? `${Math.round(r.kg / media)} pz (${r.kg.toFixed(2)} kg)`
                    : `${r.kg.toFixed(2)} kg`);
            }
            if (r.pz) parti.push(`${Number.isInteger(r.pz) ? r.pz : r.pz.toFixed(2)} pz`);
            return parti.join(' + ') || '0';
        };
        const totale = righe.reduce((s, r) => s + r.incasso, 0);

        document.getElementById('vendite-righe').innerHTML = righe.length
            ? righe.map(r => `<tr class="border-b">
                    <td class="px-2 py-2 font-bold">${r.nome.replace(/</g, '&lt;')}</td>
                    <td class="px-2 py-2 text-right text-blue-700 font-bold">${testoQta(r)}</td>
                    <td class="px-2 py-2 text-right">${r.ordini.size}</td>
                    <td class="px-2 py-2 text-right">€${r.incasso.toFixed(2)}</td></tr>`).join('') +
              `<tr class="bg-gray-50 font-bold"><td class="px-2 py-2" colspan="3">Totale incasso</td><td class="px-2 py-2 text-right">€${totale.toFixed(2)}</td></tr>`
            : '<tr><td colspan="4" class="px-2 py-4 text-center text-gray-500">Nessuna vendita in questo periodo</td></tr>';

        const nomiStato = { tutti: 'tutti gli ordini', delivered: 'solo consegnati', aperti: 'solo da consegnare' };
        document.getElementById('vendite-sintesi').textContent =
            `Dal ${Utils.formatDate(da)} al ${Utils.formatDate(a)} · ${ordiniCoinvolti.size} ${ordiniCoinvolti.size === 1 ? 'ordine' : 'ordini'} · ${nomiStato[stato]}` +
            (scelti.size ? ` · ${scelti.size} prodotti scelti` : ' · tutti i prodotti');
        resultDiv.classList.remove('hidden');

        this.currentProductFilter = {
            da, a, righe,
            orders: ordini.filter(o => ordiniCoinvolti.has(o.id))
        };
    },

    copiaVendite() {
        const f = this.currentProductFilter;
        if (!f) return;
        const nomi = r => {
            const media = r.prod && parseFloat(r.prod.averageWeight);
            const p = [];
            if (r.kg) p.push(media > 0 ? `${Math.round(r.kg / media)} pz (${r.kg.toFixed(2)} kg)` : `${r.kg.toFixed(2)} kg`);
            if (r.pz) p.push(`${r.pz} pz`);
            return p.join(' + ') || '0';
        };
        const testo = `Vendite dal ${Utils.formatDate(f.da)} al ${Utils.formatDate(f.a)}\n` +
            f.righe.map(r => `${r.nome}: ${nomi(r)} (${r.ordini.size} ordini)`).join('\n');
        const ok = () => Utils.showToast("📄 Riepilogo copiato", "success");
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(testo).then(ok).catch(() => Utils.showToast("⚠️ Copia non riuscita", "error"));
        } else {
            Utils.showToast("⚠️ Copia non disponibile su questo telefono", "error");
        }
    },

    // ---- Excel (.xlsx) delle vendite: per categoria, prodotti in ordine alfabetico, niente prodotti a zero ----
    righeExcelVendite() {
        const f = this.currentProductFilter;
        if (!f) return [];
        const confronta = (x, y) => String(x).localeCompare(String(y), 'it', { sensitivity: 'base' });
        const gruppi = new Map();
        f.righe.forEach(r => {
            const kg = Math.round((r.kg || 0) * 1000) / 1000;
            const pz = Math.round((r.pz || 0) * 1000) / 1000;
            if (kg <= 0 && pz <= 0) return; // prodotti mai venduti: fuori dall'elenco
            const media = r.prod && parseFloat(r.prod.averageWeight);
            const pezzi = pz + (kg > 0 && media > 0 ? Math.round(kg / media) : 0);
            const cat = ((r.prod && r.prod.category) || '').trim() || 'Senza categoria';
            if (!gruppi.has(cat)) gruppi.set(cat, []);
            gruppi.get(cat).push({ nome: r.nome, pezzi: pezzi || null, kg: kg || null, ordini: r.ordini.size });
        });
        return [...gruppi.keys()]
            .sort((a, b) => (a === 'Senza categoria') - (b === 'Senza categoria') || confronta(a, b))
            .map(cat => ({ categoria: cat, prodotti: gruppi.get(cat).sort((x, y) => confronta(x.nome, y.nome)) }));
    },

    scaricaExcelVendite() {
        const f = this.currentProductFilter;
        if (!f) { Utils.showToast('⚠️ Premi prima "Calcola"', 'error'); return; }
        const gruppi = this.righeExcelVendite();
        if (!gruppi.length) { Utils.showToast('⚠️ Nessun prodotto venduto da scaricare', 'warning'); return; }
        try {
            const periodo = f.da === f.a ? Utils.formatDate(f.da) : `dal ${Utils.formatDate(f.da)} al ${Utils.formatDate(f.a)}`;
            const righe = [];
            righe.push([{ v: `Vendite ${periodo}`, s: 1 }]);
            righe.push([]);
            righe.push([{ v: 'Prodotto', s: 2 }, { v: 'Pezzi', s: 2 }, { v: 'Kg', s: 2 }, { v: 'Ordini', s: 2 }]);
            gruppi.forEach(g => {
                righe.push([{ v: g.categoria.toUpperCase(), s: 3 }, { v: '', s: 3 }, { v: '', s: 3 }, { v: '', s: 3 }]);
                g.prodotti.forEach(p => righe.push([
                    { v: p.nome },
                    { v: p.pezzi },
                    { v: p.kg, s: 4 },
                    { v: p.ordini }
                ]));
                righe.push([]);
            });
            const blob = this.creaXlsx('Vendite', righe, [38, 10, 10, 10]);
            const nome = f.da === f.a ? `vendite-${f.da}.xlsx` : `vendite-${f.da}-${f.a}.xlsx`;
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url; a.download = nome;
            document.body.appendChild(a); a.click(); a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 10000);
            Utils.showToast('📥 Excel scaricato', 'success');
        } catch (e) {
            console.error('Errore Excel', e);
            Utils.showToast('❌ Non sono riuscito a creare il file: ' + e.message, 'error');
        }
    },

    // Crea un vero file .xlsx senza librerie esterne (funziona anche senza internet).
    // righe = elenco di righe, ogni riga = elenco di celle { v: valore, s: stile }.
    // Stili: 0 normale, 1 titolo, 2 intestazione, 3 categoria, 4 numero con 2 decimali.
    creaXlsx(nomeFoglio, righe, larghezze) {
        const esc = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
        const lettera = i => String.fromCharCode(65 + i);
        let sheetRows = '';
        righe.forEach((riga, r) => {
            const celle = riga.map((c, i) => {
                if (!c || c.v === null || c.v === undefined || c.v === '') {
                    return c && c.s ? `<c r="${lettera(i)}${r + 1}" s="${c.s}"/>` : '';
                }
                const rif = `${lettera(i)}${r + 1}`;
                const st = c.s ? ` s="${c.s}"` : '';
                if (typeof c.v === 'number') return `<c r="${rif}"${st}><v>${c.v}</v></c>`;
                return `<c r="${rif}"${st} t="inlineStr"><is><t xml:space="preserve">${esc(c.v)}</t></is></c>`;
            }).join('');
            sheetRows += `<row r="${r + 1}">${celle}</row>`;
        });
        const cols = (larghezze || []).map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('');
        const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cols>${cols}</cols><sheetData>${sheetRows}</sheetData></worksheet>`;
        const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="4"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="14"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>
<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF563522"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF6E0BB"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="5"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="2" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="0" fontId="3" fillId="3" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="2" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;
        const file = {
            '[Content_Types].xml': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>',
            '_rels/.rels': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
            'xl/workbook.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${esc(nomeFoglio)}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
            'xl/_rels/workbook.xml.rels': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>',
            'xl/styles.xml': styles,
            'xl/worksheets/sheet1.xml': sheet
        };
        return this.creaZip(file);
    },

    // Zip semplice (senza compressione), quanto basta per un file .xlsx
    creaZip(files) {
        const enc = new TextEncoder();
        if (!this._tabellaCrc) {
            this._tabellaCrc = new Uint32Array(256);
            for (let n = 0; n < 256; n++) {
                let c = n;
                for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
                this._tabellaCrc[n] = c >>> 0;
            }
        }
        const crc32 = dati => {
            let c = 0xFFFFFFFF;
            for (let i = 0; i < dati.length; i++) c = this._tabellaCrc[(c ^ dati[i]) & 0xFF] ^ (c >>> 8);
            return (c ^ 0xFFFFFFFF) >>> 0;
        };
        const parti = [];
        const centrale = [];
        let posizione = 0;
        const u16 = n => [n & 255, (n >>> 8) & 255];
        const u32 = n => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];
        Object.keys(files).forEach(nome => {
            const nomeB = enc.encode(nome);
            const dati = enc.encode(files[nome]);
            const crc = crc32(dati);
            const locale = new Uint8Array([0x50, 0x4B, 0x03, 0x04, ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21),
                ...u32(crc), ...u32(dati.length), ...u32(dati.length), ...u16(nomeB.length), ...u16(0), ...nomeB]);
            parti.push(locale, dati);
            centrale.push(new Uint8Array([0x50, 0x4B, 0x01, 0x02, ...u16(20), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21),
                ...u32(crc), ...u32(dati.length), ...u32(dati.length), ...u16(nomeB.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0),
                ...u32(0), ...u32(posizione), ...nomeB]));
            posizione += locale.length + dati.length;
        });
        const dimCentrale = centrale.reduce((t, c) => t + c.length, 0);
        const fine = new Uint8Array([0x50, 0x4B, 0x05, 0x06, ...u16(0), ...u16(0), ...u16(centrale.length), ...u16(centrale.length),
            ...u32(dimCentrale), ...u32(posizione), ...u16(0)]);
        return new Blob([...parti, ...centrale, fine], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    },

    // Mostra ordini filtrati per prodotto
    showProductOrders() {
        if (!this.currentProductFilter) return;

        const f = this.currentProductFilter;
        const orders = f.orders;

        // La lista degli ordini sta nella scheda "Ordini": bisogna aprirla, altrimenti resta nascosta
        this.switchTab('orders');
        this.displayOrders(orders);

        const riepilogo = document.getElementById('orders-filter-summary');
        if (riepilogo) {
            riepilogo.innerHTML = `📊 <strong>${orders.length} ${orders.length === 1 ? 'ordine' : 'ordini'}</strong> dalle statistiche: dal ${Utils.formatDate(f.da)} al ${Utils.formatDate(f.a)}. ` +
                `<button type="button" onclick="app.clearOrderFilters()" style="background:#f6e0bb; color:#563522; border-radius:8px; padding:4px 12px; min-height:36px; font-weight:700;">Vedi tutti gli ordini</button>`;
        }

        window.scrollTo({ top: 0, behavior: 'smooth' });
    },

    openNewOrderModal() {
        console.log("📦 Apertura modal nuovo ordine...");

        this.editingOrderId = null;
        this.openModal('new-order-modal');

        // Popola lista clienti ricercabile
        this.populateCustomersList();

        // Reset campi cliente e consegna
        document.getElementById('order-customer-search').value = '';
        document.getElementById('order-customer').value = '';
        document.getElementById('order-customer-list').classList.add('hidden');
        document.getElementById('order-delivery-date').value = Utils.today();
        document.getElementById('order-delivery-time').value = '';
        document.getElementById('order-delivery-period').value = '';
        this.mostraFascia();
        this.rendiScorciatoieData();
        document.getElementById('order-notes').value = '';
        this.mostraNoteVelociOrdine();
        document.getElementById('order-deposit').value = '';
        document.getElementById('order-deposit-paid').checked = false;

        // Reset carrello
        this.orderItems = [];
        this.editingCartIndex = null;

        // Reset form prodotti autocomplete
        const searchInput = document.getElementById('cart-product-search');
        if (searchInput) searchInput.value = '';

        const autocompleteList = document.getElementById('product-autocomplete-list');
        if (autocompleteList) autocompleteList.classList.add('hidden');

        // Mostra carrello vuoto
        this.displayCartItems();

        // Reset totale
        this.updateOrderTotal();

        // Altre opzioni chiuse, errori tolti, prodotti più ordinati
        const altre = document.getElementById('order-altre-opzioni');
        if (altre) altre.open = false;
        document.querySelectorAll('#new-order-modal .campo-errore').forEach(e => e.classList.remove('campo-errore'));
        this.mostraPiuOrdinati();

        const modalTitle = document.querySelector('#new-order-modal h3');
        if (modalTitle) {
            modalTitle.textContent = '📦 Nuovo Ordine';
        }
    },

    // Prodotti più ordinati: bottoni rapidi (aprono la STESSA finestra quantità della ricerca, quindi
    // peso medio / pezzi diretti / kg diretti restano gestiti esattamente come prima)
    mostraPiuOrdinati() {
        const box = document.getElementById('cart-top-products');
        if (!box) return;
        const conta = {};
        OrdersModule.lista().forEach(o => {
            if (o.status === 'cancelled') return;
            (o.items || []).forEach(i => { conta[i.productId] = (conta[i.productId] || 0) + 1; });
        });
        const pulisci = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        const top = Object.entries(conta)
            .sort((a, b) => b[1] - a[1])
            .map(([id]) => ProductsModule.getProductById(id))
            .filter(pr => pr && pr.active !== false)
            .slice(0, 8);
        if (!top.length) { box.innerHTML = ''; return; }
        box.innerHTML = `<p class="text-xs text-gray-500 mb-1">I più ordinati</p>
            <div class="flex flex-wrap gap-2">${top.map(pr =>
                `<button type="button" onclick="app.selectProductFromAutocomplete('${pr.id}')"
                    class="rounded-full px-3 py-2 text-sm font-medium" style="background:#ede9fe; color:#4c1d95;">${pulisci(pr.name)}</button>`
            ).join('')}</div>`;
    },

    // Evidenzia un campo sbagliato, avvisa e scorre fin lì
    segnalaErrore(idCampo, messaggio) {
        Utils.showToast(messaggio, "error");
        const campo = document.getElementById(idCampo);
        if (!campo) return;
        campo.classList.add('campo-errore');
        try { campo.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) { /* solo grafica */ }
        const togli = () => { campo.classList.remove('campo-errore'); campo.removeEventListener('input', togli); };
        campo.addEventListener('input', togli);
    },

    // ---- Telefoni e doppioni clienti ----
    normalizzaTelefono(valore) {
        const t = String(valore || '').trim();
        if (!t) return '';
        if (!/\d/.test(t.replace(/^\+39/, ''))) return '';   // solo "+39" senza numero
        if (t.startsWith('+')) return t;
        if (t.startsWith('00')) return '+' + t.slice(2);
        return '+39 ' + t;
    },

    chiaveTelefono(valore) {
        let c = String(valore || '').replace(/\D/g, '');
        if (c.startsWith('0039')) c = c.slice(4);
        else if (c.startsWith('39') && c.length > 10) c = c.slice(2);
        return c;
    },

    // Cerca un cliente già esistente con lo stesso telefono o lo stesso nome e cognome
    trovaDuplicatoCliente({ phone, firstName, lastName, escludiId }) {
        const chiave = this.chiaveTelefono(phone);
        const fn = String(firstName || '').trim().toLowerCase();
        const ln = String(lastName || '').trim().toLowerCase();
        for (const c of CustomersModule.customers) {
            if (c.id === escludiId || c.deleted) continue;
            if (chiave.length >= 6 && this.chiaveTelefono(c.phone) === chiave) return { cliente: c, motivo: 'telefono' };
            if (fn && ln && String(c.firstName || '').toLowerCase() === fn && String(c.lastName || '').toLowerCase() === ln) {
                return { cliente: c, motivo: 'nome' };
            }
        }
        return null;
    },

    testoDuplicato(trovato) {
        if (!trovato) return '';
        const nome = `${trovato.cliente.firstName || ''} ${trovato.cliente.lastName || ''}`.trim();
        return trovato.motivo === 'telefono'
            ? `⚠️ Esiste già un cliente con questo numero: ${nome}`
            : `⚠️ Esiste già un cliente con questo nome: ${nome}`;
    },

    controllaDuplicatoCliente() {
        const avviso = document.getElementById('customer-duplicato');
        if (!avviso) return;
        const trovato = this.trovaDuplicatoCliente({
            phone: document.getElementById('customer-phone').value,
            firstName: document.getElementById('customer-firstname').value,
            lastName: document.getElementById('customer-lastname').value,
            escludiId: this.editingCustomerId
        });
        avviso.textContent = this.testoDuplicato(trovato);
        avviso.classList.toggle('hidden', !trovato);
    },

    controllaDuplicatoRapido() {
        const avviso = document.getElementById('quick-duplicato');
        if (!avviso) return;
        const trovato = this.trovaDuplicatoCliente({
            phone: document.getElementById('quick-customer-phone').value,
            firstName: document.getElementById('quick-customer-firstname').value,
            lastName: document.getElementById('quick-customer-lastname').value
        });
        avviso.textContent = this.testoDuplicato(trovato);
        avviso.classList.toggle('hidden', !trovato);
    },

    orderItems: [],

    populateCustomersList() {
        console.log("📋 INIZIO populateCustomersList");

        const allCustomers = CustomersModule.getAllCustomers('name');
        console.log("📊 Tutti i clienti:", allCustomers.length);

        const customers = allCustomers.filter(c => c.type !== 'fornitore');
        console.log("📊 Clienti (no fornitori):", customers.length);

        const listContainer = document.getElementById('order-customer-list');
        console.log("📦 Container trovato:", !!listContainer);

        if (!listContainer) {
            console.error("❌ order-customer-list non trovato!");
            return;
        }

        // ✅ NUOVO: Pulsante "+ Nuovo Cliente" in cima
        let html = `
        <div class="new-customer-button sticky top-0 bg-green-50 border-b-2 border-green-200 p-3 hover:bg-green-100 cursor-pointer" onclick="App.openQuickAddCustomerModal()">
            <div class="flex items-center justify-center gap-2 text-green-700 font-bold">
                <span class="text-2xl">+</span>
                <span>Aggiungi Nuovo Cliente</span>
            </div>
        </div>
        <div id="order-customer-crea" class="hidden p-3 cursor-pointer border-b font-bold"
             style="background:#fef3c7; color:#563522;" onclick="app.apriNuovoClienteDaRicerca()"></div>
        `;

        html += customers.map(c => {
            const fullName = `${c.firstName} ${c.lastName}`;
            return `
            <div class="customer-item p-3 hover:bg-blue-50 cursor-pointer border-b"
                 data-id="${c.id}"
                 data-name="${fullName}">
                <div class="font-bold">${fullName}</div>
                ${c.phone ? `<div class="text-sm text-gray-600">📞 ${c.phone}</div>` : ''}
            </div>
        `;
        }).join('');

        listContainer.innerHTML = html;

        console.log("✅ HTML generato, lunghezza:", listContainer.innerHTML.length);

        // Aggiungi event listener ai clienti esistenti
        const items = document.querySelectorAll('.customer-item');
        console.log("👥 Customer items trovati:", items.length);

        items.forEach(item => {
            item.addEventListener('click', () => {
                const id = item.dataset.id;
                const name = item.dataset.name;
                console.log("🖱️ Click su cliente:", name);
                app.selectCustomer(id, name);
            });
        });

        console.log("✅ FINE populateCustomersList");
    },

    filterCustomerDropdown() {
        const searchInput = document.getElementById('order-customer-search');
        const listContainer = document.getElementById('order-customer-list');
        const query = searchInput.value.toLowerCase();

        console.log("🔍 Ricerca:", query); // ← DEBUG

        // ← MOSTRA SEMPRE IL DROPDOWN
        listContainer.classList.remove('hidden');

        const items = document.querySelectorAll('.customer-item');
        let visibleCount = 0;

        items.forEach(item => {
            const name = item.dataset.name.toLowerCase();
            if (!query || name.includes(query)) {
                item.style.display = 'block';
                visibleCount++;
            } else {
                item.style.display = 'none';
            }
        });

        console.log("👀 Clienti visibili:", visibleCount); // ← DEBUG

        // Riga "Crea nuovo cliente" con il testo scritto (se non esiste già uguale)
        const crea = document.getElementById('order-customer-crea');
        const testo = searchInput.value.trim();
        if (crea) {
            const esatto = Array.from(items).some(i => i.dataset.name.toLowerCase() === testo.toLowerCase());
            if (testo && !esatto) {
                crea.textContent = `➕ Crea nuovo cliente "${testo}"`;
                crea.classList.remove('hidden');
            } else {
                crea.classList.add('hidden');
            }
        }
    },

    apriNuovoClienteDaRicerca() {
        const testo = document.getElementById('order-customer-search').value.trim();
        this.openQuickAddCustomerModal(testo);
    },

    selectCustomer(customerId, customerName) {
        console.log("✅ Cliente selezionato:", customerId, customerName); // ← DEBUG

        document.getElementById('order-customer').value = customerId;
        document.getElementById('order-customer-search').value = customerName;
        document.getElementById('order-customer-list').classList.add('hidden');
    },

    showCustomerDropdown() {
        const listContainer = document.getElementById('order-customer-list');
        if (listContainer) {
            listContainer.classList.remove('hidden');
        }
    },

    // ✅ NUOVO: Modal veloce per aggiungere cliente
    openQuickAddCustomerModal(testoRicerca = '') {
        const modalHtml = `
        <div class="space-y-responsive">
            <h3 class="modal-heading-responsive">👤 Aggiungi Nuovo Cliente</h3>
            
            <div class="form-group-responsive">
                <label>Nome</label>
                <input type="text" id="quick-customer-firstname" class="input-responsive" placeholder="Mario">
            </div>
            
            <div class="form-group-responsive">
                <label>Cognome</label>
                <input type="text" id="quick-customer-lastname" class="input-responsive" placeholder="Rossi">
            </div>
            
            <div class="form-group-responsive">
                <label>Telefono *</label>
                <input type="tel" id="quick-customer-phone" inputmode="tel" class="input-responsive" placeholder="+39 333 123 4567" required oninput="App.controllaDuplicatoRapido()">
                <div id="quick-duplicato" class="hidden" style="margin-top:8px; padding:8px 10px; border-radius:8px; background:#fef3c7; color:#78350f; font-size:14px;"></div>
            </div>

            <label style="display:flex; align-items:center; gap:10px; margin: 4px 0 12px; cursor:pointer;">
                <input type="checkbox" id="quick-benvenuto" checked style="width:22px; height:22px;">
                <span>🎁 Manda il messaggio di benvenuto Fidelity su WhatsApp</span>
            </label>

            <p style="font-size:13px; color:#6b7280; margin-bottom:12px;">Basta Nome o Cognome. Gli altri dati si completano dopo, dalla sezione Clienti.</p>
            
            <div class="button-group-responsive">
                <button onclick="App.closeQuickAddCustomerModal()" class="btn-responsive btn-secondary-responsive" style="flex: 1;">
                    Annulla
                </button>
                <button onclick="App.saveQuickCustomer()" class="btn-responsive btn-success-responsive" style="flex: 1;">
                    ✅ Salva e Seleziona
                </button>
            </div>
        </div>
    `;

        const div = document.createElement('div');
        div.id = 'quick-add-customer-modal';
        div.innerHTML = `
        <div class="modal-overlay" onclick="event.stopPropagation()">
            <div class="modal-content-responsive" onclick="event.stopPropagation()">
                ${modalHtml}
            </div>
        </div>
    `;
        document.body.appendChild(div);

        // Precompila con quello che era stato scritto nella ricerca
        const pezzi = String(testoRicerca || '').trim().split(/\s+/).filter(Boolean);
        document.getElementById('quick-customer-firstname').value = pezzi[0] || '';
        document.getElementById('quick-customer-lastname').value = pezzi.slice(1).join(' ');
        document.getElementById('quick-customer-phone').value = '+39 ';
        this.controllaDuplicatoRapido();

        setTimeout(() => {
            const campoTel = document.getElementById('quick-customer-phone');
            if (campoTel) { campoTel.focus(); campoTel.setSelectionRange(campoTel.value.length, campoTel.value.length); }
        }, 100);
    },

    saveQuickCustomer() {
        const firstName = document.getElementById('quick-customer-firstname').value.trim();
        const lastName = document.getElementById('quick-customer-lastname').value.trim();
        const phone = this.normalizzaTelefono(document.getElementById('quick-customer-phone').value);
        const mandaBenvenuto = !!(document.getElementById('quick-benvenuto') || {}).checked;

        // ✅ Validazione: almeno uno tra nome e cognome + telefono obbligatorio
        if (!firstName && !lastName) {
            Utils.showToast("❌ Inserisci almeno Nome o Cognome", "error");
            return;
        }

        if (!phone) {
            Utils.showToast("❌ Il telefono è obbligatorio", "error");
            return;
        }

        const customerData = {
            firstName: firstName,
            lastName: lastName,
            phone: phone,
            email: '',
            address: '',
            notes: 'Cliente aggiunto rapidamente da ordine'
        };

        const doppio = this.trovaDuplicatoCliente({ phone, firstName, lastName });
        if (doppio && !confirm(`${this.testoDuplicato(doppio)}\n\nCreare un nuovo cliente comunque?`)) {
            return;
        }

        const newCustomer = CustomersModule.addCustomer(customerData);

        if (newCustomer) {
            this.closeQuickAddCustomerModal();
            this.populateCustomersList();

            // Usa display name per fullName
            const fullName = WhatsAppModule.getDisplayName(newCustomer);
            this.selectCustomer(newCustomer.id, fullName);

            Utils.showToast(`✅ Cliente "${fullName}" aggiunto!`, "success");

            // Messaggio di benvenuto Fidelity (se la casella era spuntata)
            if (mandaBenvenuto && newCustomer.phone) {
                setTimeout(() => WhatsAppModule.sendWelcomeMessage(newCustomer), 300);
            }
        }
    },

    // ✅ NUOVO: Chiudi modal veloce
    closeQuickAddCustomerModal() {
        document.getElementById('quick-add-customer-modal')?.remove();
    },

    filterProducts(itemId) {
        const itemDiv = document.getElementById(itemId);
        const searchInput = itemDiv.querySelector(`.product-search-${itemId}`);
        const categoryFilter = itemDiv.querySelector(`.product-category-filter-${itemId}`);
        const select = itemDiv.querySelector('.order-item-product');

        const searchQuery = searchInput.value.toLowerCase();
        const selectedCategory = categoryFilter.value;

        Array.from(select.options).forEach(option => {
            if (option.value === '') {
                option.style.display = 'block';
                return;
            }

            const name = option.dataset.name || '';
            const category = option.dataset.category || '';

            const matchesSearch = !searchQuery || name.includes(searchQuery);
            const matchesCategory = !selectedCategory || category === selectedCategory;

            if (matchesSearch && matchesCategory) {
                option.style.display = 'block';
            } else {
                option.style.display = 'none';
            }
        });
    },

    // Popola dropdown prodotti nel form
    // ==========================================
    // AUTOCOMPLETE PRODOTTI
    // ==========================================

    showProductAutocomplete() {
        const searchInput = document.getElementById('cart-product-search');
        const list = document.getElementById('product-autocomplete-list');
        const query = searchInput.value.toLowerCase().trim();

        if (query.length < 2) {
            list.classList.add('hidden');
            return;
        }

        // Filtra prodotti attivi
        const products = ProductsModule.products.filter(p =>
            p.name.toLowerCase().includes(query) && p.active !== false
        );

        if (products.length === 0) {
            list.innerHTML = '<div class="no-results">Nessun prodotto trovato</div>';
            list.classList.remove('hidden');
            return;
        }

        // Genera lista
        list.innerHTML = products.map((p, index) => `
        <div class="product-autocomplete-item ${index === 0 ? 'selected' : ''}" 
             data-product-id="${p.id}"
             data-price="${p.price}"
             data-unit="${p.unit}"
             data-mode="${p.mode || 'pieces'}"
             data-weight="${p.averageWeight || 0}"
             onclick="app.selectProductFromAutocomplete('${p.id}')">
            <div>
                <div class="product-name">${p.name}</div>
                <div class="text-xs text-gray-500">${p.category || ''}</div>
            </div>
            <div class="product-price">€${p.price.toFixed(2)}</div>
        </div>
    `).join('');

        list.classList.remove('hidden');
    },

    handleProductKeydown(event) {
        const list = document.getElementById('product-autocomplete-list');

        if (event.key === 'Enter') {
            event.preventDefault();

            // Seleziona primo prodotto (quello con classe 'selected')
            const firstItem = list.querySelector('.product-autocomplete-item.selected');
            if (firstItem) {
                const productId = firstItem.getAttribute('data-product-id');
                this.selectProductFromAutocomplete(productId);
            }
        } else if (event.key === 'Escape') {
            list.classList.add('hidden');
            document.getElementById('cart-product-search').value = '';
        }
    },

    selectProductFromAutocomplete(productId) {
        const product = ProductsModule.getProductById(productId);
        if (!product) return;

        // Chiudi autocomplete
        document.getElementById('product-autocomplete-list').classList.add('hidden');

        // Scegliere un prodotto dalla ricerca significa SEMPRE aggiungerne uno nuovo
        // (un "modifica" rimasto a metà non deve sostituire un'altra riga)
        this.editingCartIndex = null;

        // Mostra modal per quantità
        this.showQuantityModal(product);
    },

    annullaQuantita() {
        const m = document.getElementById('quick-quantity-modal');
        if (m) m.remove();
        this.editingCartIndex = null;
        const campo = document.getElementById('cart-product-search');
        if (campo) campo.value = '';
    },

    showQuantityModal(product) {
        // Mai due finestre quantità insieme (un doppio tocco ne apriva due con gli stessi campi)
        const aperta = document.getElementById('quick-quantity-modal');
        if (aperta) aperta.remove();
        const notaIniziale = (this.editingCartIndex !== null && this.orderItems[this.editingCartIndex])
            ? (this.orderItems[this.editingCartIndex].note || '') : '';
        const noteVeloci = this.noteFrequentiProdotto(product.id);
        const modalHtml = `
        <div class="space-y-responsive">
            <h3 class="modal-heading-responsive">📦 ${product.name}</h3>
            
            <div class="alert-box-responsive" style="background-color: #f3e8ff; border-left: 4px solid #9333ea;">
                <p class="text-lg font-bold text-purple-700">€${product.price.toFixed(2)} / ${product.unit || 'kg'}</p>
                ${product.mode === 'weight' && product.averageWeight ? `<p class="text-sm text-gray-600">Peso medio: ${parseFloat(product.averageWeight).toFixed(2)} kg/pz</p>` : ''}
            </div>
            
            <div class="form-group-responsive">
                <label>Quantità ${product.unit === 'pz' ? '(pezzi)' : product.mode === 'weight' ? '(pezzi, converti automaticamente in kg)' : '(kg)'}</label>
                <input type="number" id="quick-quantity" class="input-responsive" value="1" min="0.01" step="0.01" autofocus>
            </div>

            <div class="form-group-responsive">
                <label>📝 Nota su questo prodotto (facoltativa)</label>
                <input type="text" id="quick-note" class="input-responsive" maxlength="150"
                       value="${this._escProd(notaIniziale)}" placeholder="Es: dividere in 2 sacchetti">
                <div id="quick-note-chips">${noteVeloci.length ? `<p class="text-xs text-gray-500 mt-2">Usate spesso con questo prodotto:</p>${this.htmlChipNote(noteVeloci, 'app.toccaNotaProdotto')}` : ''}</div>
            </div>
            
            <div class="button-group-responsive">
                <button onclick="app.annullaQuantita()" 
                        class="btn-responsive btn-secondary-responsive" style="flex: 1;">
                    Annulla
                </button>
                <button onclick="app.confirmQuickAddProduct('${product.id}')" 
                        class="btn-responsive btn-primary-responsive" style="flex: 1; background-color: #9333ea;">
                    ✓ Aggiungi al Carrello
                </button>
            </div>
        </div>
    `;

        const div = document.createElement('div');
        div.id = 'quick-quantity-modal';
        div.innerHTML = `
        <div class="modal-overlay" onclick="event.stopPropagation()">
            <div class="modal-content-responsive" onclick="event.stopPropagation()">
                ${modalHtml}
            </div>
        </div>
    `;
        document.body.appendChild(div);

        // Focus su input quantità
        setTimeout(() => {
            this.evidenziaChipNote('quick-note', 'quick-note-chips', ',');
            const campoNota = document.getElementById('quick-note');
            if (campoNota) {
                campoNota.addEventListener('input', () => this.evidenziaChipNote('quick-note', 'quick-note-chips', ','));
                campoNota.addEventListener('keydown', (e) => { if (e.key === 'Enter') this.confirmQuickAddProduct(product.id); });
            }
            const input = document.getElementById('quick-quantity');
            if (!input) return; // finestra già chiusa
            input.focus();
            input.select();

            // Enter per confermare
            input.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') {
                    this.confirmQuickAddProduct(product.id);
                }
            });
        }, 100);
    },

    confirmQuickAddProduct(productId) {
        const product = ProductsModule.getProductById(productId);
        const quantity = parseFloat(document.getElementById('quick-quantity').value);

        if (!product || !quantity || quantity <= 0) {
            Utils.showToast("Quantità non valida", "error");
            return;
        }

        // Calcola quantità finale e unità in base al mode
        let finalQuantity = quantity;
        let unit = product.unit || 'pz';

        if (product.mode === 'weight') {
            const avgWeight = parseFloat(product.averageWeight);
            if (avgWeight && avgWeight > 0) {
                // Converti pezzi in kg
                finalQuantity = quantity * avgWeight;
                unit = 'kg';
            } else {
                // Se non c'è peso medio valido, tratta come pezzi normali
                console.warn(`⚠️ Prodotto ${product.name} ha mode='weight' ma averageWeight non valido:`, product.averageWeight);
                finalQuantity = quantity;
                unit = 'pz';
            }
        } else if (product.mode === 'kg') {
            finalQuantity = quantity;
            unit = 'kg';
        } else {
            // mode === 'pieces' o default
            finalQuantity = quantity;
            unit = 'pz';
        }

        // Aggiungi al carrello
        const nota = ((document.getElementById('quick-note') || {}).value || '').trim();
        const cartItem = {
            productId: product.id,
            quantity: finalQuantity,
            unit: unit,
            mode: product.mode || 'pieces',
            price: product.price,
            prepared: false,
            ...(nota ? { note: nota } : {})
        };

        if (this.editingCartIndex !== null) {
            // Modifica esistente
            this.orderItems[this.editingCartIndex] = cartItem;
            this.editingCartIndex = null;
            Utils.showToast(`✓ ${product.name} modificato!`, "success");
        } else {
            // Nuovo
            this.orderItems.push(cartItem);
            Utils.showToast(`✓ ${product.name} aggiunto!`, "success");
        }

        // Chiudi modal
        document.getElementById('quick-quantity-modal').remove();

        // Reset search
        document.getElementById('cart-product-search').value = '';

        // Aggiorna carrello
        this.displayCartItems();
        this.updateOrderTotal();
    },

    // Aggiungi prodotto al carrello
    addProductToCart() {
        const select = document.getElementById('cart-product-select');
        const quantity = parseFloat(document.getElementById('cart-quantity').value);
        const price = parseFloat(document.getElementById('cart-price').value);

        if (!select.value) {
            Utils.showToast("Seleziona un prodotto", "error");
            return;
        }

        if (!quantity || quantity <= 0) {
            Utils.showToast("Inserisci una quantità valida", "error");
            return;
        }

        const option = select.options[select.selectedIndex];
        const productId = select.value;
        const weight = parseFloat(option.dataset.weight) || 0;
        const mode = option.dataset.mode || 'pieces';

        let finalQuantity = quantity;
        let unit = 'pz';

        switch (mode) {
            case 'weight':
                if (weight > 0) {
                    finalQuantity = weight * quantity;
                    unit = 'kg';
                }
                break;
            case 'pieces':
                finalQuantity = quantity;
                unit = 'pz';
                break;
            case 'kg':
                finalQuantity = quantity;
                unit = 'kg';
                break;
        }

        const cartItem = {
            productId: productId,
            quantity: finalQuantity,
            unit: unit,
            mode: mode,
            price: price,
            prepared: false
        };

        if (this.editingCartIndex !== null) {
            // Modifica esistente
            this.orderItems[this.editingCartIndex] = cartItem;
            this.editingCartIndex = null;
        } else {
            // Nuovo
            this.orderItems.push(cartItem);
        }

        // Reset form
        document.getElementById('cart-product-select').value = '';
        document.getElementById('cart-product-search').value = '';
        document.getElementById('cart-quantity').value = '1';
        document.getElementById('cart-price').value = '0';

        // Aggiorna visualizzazione
        this.displayCartItems();
        this.updateOrderTotal();
    },

    // Mostra prodotti nel carrello
    displayCartItems() {
        const container = document.getElementById('cart-items-list');
        const emptyMsg = document.getElementById('cart-empty-message');

        if (!container) return;

        if (this.orderItems.length === 0) {
            container.innerHTML = '';
            if (emptyMsg) emptyMsg.classList.remove('hidden');
            return;
        }

        if (emptyMsg) emptyMsg.classList.add('hidden');

        container.innerHTML = this.orderItems.map((item, index) => {
            const product = ProductsModule.getProductById(item.productId);
            if (!product) return '';

            const displayQty = item.mode === 'weight' ?
                `${(item.quantity / (product.averageWeight || 1)).toFixed(0)} pz (${item.quantity.toFixed(2)} kg)` :
                `${item.quantity.toFixed(2)} ${item.unit}`;

            return `
            <div class="bg-white border-2 border-gray-200 rounded-lg p-3 flex items-center justify-between">
                <div class="flex-1">
                    <p class="font-bold text-gray-800">${product.name}</p>
                    <p class="text-sm text-gray-600">${displayQty} × ${Utils.formatPrice(item.price)} = ${Utils.formatPrice(item.quantity * item.price)}</p>
                    ${(item.note || '').trim() ? `<p class="text-sm font-bold mt-1 rounded px-2 py-1" style="background:#fff3c4; color:#5c3b00;">📝 ${this._escProd(item.note.trim())}</p>` : ''}
                </div>
                <div class="flex gap-2">
                    <button onclick="app.editCartItem(${index})" 
                            class="bg-blue-500 text-white px-3 py-2 rounded-lg hover:bg-blue-600">
                        ✏️
                    </button>
                    <button onclick="app.removeCartItem(${index})" 
                            class="bg-red-500 text-white px-3 py-2 rounded-lg hover:bg-red-600">
                        🗑️
                    </button>
                </div>
            </div>
        `;
        }).join('');
    },

    // Modifica prodotto nel carrello
    editCartItem(index) {
        const item = this.orderItems[index];
        if (!item) return;

        const product = ProductsModule.getProductById(item.productId);
        if (!product) return;

        // Calcola quantità originale (pezzi se weight mode)
        let displayQty = item.quantity;
        if (item.mode === 'weight' && product.averageWeight > 0) {
            displayQty = item.quantity / product.averageWeight;
        }

        // Imposta editing index
        this.editingCartIndex = index;

        // Apri modal quantità con valore pre-compilato
        this.showQuantityModal(product);

        // Pre-compila quantità
        setTimeout(() => {
            const campoQta = document.getElementById('quick-quantity');
            if (campoQta) campoQta.value = displayQty.toFixed(2);
        }, 100);
    },

    // Rimuovi prodotto dal carrello
    removeCartItem(index) {
        this.orderItems.splice(index, 1);
        this.displayCartItems();
        this.updateOrderTotal();
    },

    updateOrderTotal() {
        let total = 0;

        this.orderItems.forEach(item => {
            total += item.quantity * item.price;
        });

        const totalElement = document.getElementById('order-total');
        if (totalElement) {
            totalElement.textContent = Utils.formatPrice(total);
        }
    },

    async saveOrder(buttonElement = null) {
        // Se c'è il bottone, usa protezione doppio click
        if (buttonElement) {
            await this.withLoadingState(buttonElement, async () => {
                await this._doSaveOrder();
            });
        } else {
            await this._doSaveOrder();
        }
    },

    async _doSaveOrder() {
        const customerId = document.getElementById('order-customer').value;

        if (!customerId) {
            this.segnalaErrore('order-customer-search', "❌ Seleziona un cliente");
            return;
        }

        if (!document.getElementById('order-delivery-date').value) {
            this.segnalaErrore('order-delivery-date', "❌ Scegli la data di consegna");
            return;
        }

        const items = [...this.orderItems];

        if (items.length === 0) {
            this.segnalaErrore('cart-product-search', "❌ Aggiungi almeno un prodotto");
            return;
        }

        const orderData = {
            customerId: customerId,
            items: items,
            deliveryDate: document.getElementById('order-delivery-date').value,
            deliveryTime: document.getElementById('order-delivery-time').value,
            deliveryPeriod: document.getElementById('order-delivery-time').value ? '' : document.getElementById('order-delivery-period').value,
            notes: document.getElementById('order-notes').value,
            deposit: parseFloat(document.getElementById('order-deposit').value) || 0,
            depositPaid: document.getElementById('order-deposit-paid').checked
        };

        if (!this.editingOrderId && !this._saltaControlloDoppio) {
            const doppio = this.trovaOrdineDoppio(customerId, orderData.deliveryDate);
            if (doppio) { this.chiediOrdineDoppio(doppio); return; }
        }
        this._saltaControlloDoppio = false;

        try {
            if (this.editingOrderId) {
                // ✅ MODIFICA ORDINE ESISTENTE
                console.log("🎯 [APP] STO MODIFICANDO ORDINE");
                console.log("   editingOrderId:", this.editingOrderId);
                console.log("   Nuova data:", orderData.deliveryDate);

                const result = await OrdersModule.updateOrder(this.editingOrderId, orderData);

                console.log("🎯 [APP] RISULTATO updateOrder:", result);
                console.log("   Numero ordine finale:", result?.orderNumber);

                Utils.showToast("✅ Ordine modificato!", "success");

                // ✅ CHIEDI NOTIFICA WHATSAPP MODIFICA
                if (result && WhatsAppModule && this.originalOrder) {
                    const ordinePrima = this.originalOrder;
                    WhatsAppModule.chiediInvio(
                        '✏️ Ordine modificato!\n\nAvvisare il cliente su WhatsApp?',
                        () => WhatsAppModule.sendOrderModification(result, ordinePrima)
                    );
                }

                this.editingOrderId = null;
                this.originalOrder = null; // Pulisci ordine originale

            } else {
                // ✅ NUOVO ORDINE
                const newOrder = await OrdersModule.createOrder(orderData);

                if (newOrder) {
                    WhatsAppModule.chiediInvio(
                        '✅ Ordine salvato!\n\nMandare la conferma al cliente su WhatsApp?',
                        () => WhatsAppModule.sendOrderConfirmation(newOrder)
                    );
                }
            }

            this.closeModal('new-order-modal');
            this.loadOrders();
            this.loadDashboard();
            this.applyOrderFilters();
            this.updateCustomerStats(customerId);

        } catch (error) {
            console.error("❌ Errore salvataggio ordine:", error);
            Utils.showToast("❌ Errore: " + error.message, "error");
        }
    },

    // ---- Avviso: stesso cliente, stessa data, ordine ancora aperto ----
    trovaOrdineDoppio(customerId, data) {
        return OrdersModule.getOrdersByCustomer(customerId)
            .find(o => o.deliveryDate === data && o.status !== 'delivered' && o.status !== 'cancelled') || null;
    },

    chiediOrdineDoppio(o) {
        const vecchia = document.getElementById('ordine-doppio-overlay');
        if (vecchia) vecchia.remove();
        const fasi = { prepare: 'Da preparare', assemble: 'Da assemblare', ready: 'Pronto' };
        const n = (o.items || []).length;
        const nome = this._escProd(o.customerName || (() => { const c = CustomersModule.getCustomerById(o.customerId); return c ? `${c.firstName || ''} ${c.lastName || ''}`.trim() : 'Il cliente'; })());
        const div = document.createElement('div');
        div.id = 'ordine-doppio-overlay';
        div.innerHTML = `<div class="fixed inset-0 flex items-center justify-center p-4" style="background:rgba(0,0,0,.5); z-index:10000;">
            <div class="bg-white rounded-xl p-4 w-full" style="max-width:380px;">
                <h3 class="font-bold text-lg">Ordine già presente</h3>
                <p class="text-sm mt-2">${nome} ha già un ordine per questa data:</p>
                <div style="${this._stileNota}">#${this._escProd(o.orderNumber || '')}${o.deliveryTime ? ' · ore ' + this._escProd(o.deliveryTime) : ''} · ${n} ${n === 1 ? 'prodotto' : 'prodotti'} · ${Utils.formatPrice(o.totalAmount || 0)}<br>${fasi[OrdersModule.fase(o)] || ''}</div>
                <p class="text-sm mt-2">Vuoi salvare comunque un secondo ordine?</p>
                <div class="grid grid-cols-2 gap-2 mt-3">
                    <button type="button" onclick="app.ordineDoppioApri('${o.id}')" style="background:#563522; color:#fff; border-radius:8px; font-size:14px;">Apri quello esistente</button>
                    <button type="button" onclick="app.ordineDoppioSalva()" style="background:#16a34a; color:#fff; border-radius:8px; font-size:14px;">Salva comunque</button>
                </div>
                <button type="button" onclick="document.getElementById('ordine-doppio-overlay').remove()" class="w-full mt-2 text-sm" style="background:#f6e0bb; color:#563522; border-radius:8px;">Torna all'ordine</button>
            </div></div>`;
        document.body.appendChild(div);
    },

    ordineDoppioSalva() {
        const el = document.getElementById('ordine-doppio-overlay');
        if (el) el.remove();
        this._saltaControlloDoppio = true;
        this.saveOrder();
    },

    ordineDoppioApri(orderId) {
        const el = document.getElementById('ordine-doppio-overlay');
        if (el) el.remove();
        this.closeModal('new-order-modal');
        this.viewOrderDetails(orderId);
    },

    updateCustomerStats(customerId) {
        const customer = CustomersModule.getCustomerById(customerId);
        if (!customer) return;

        // Conta ordini e spesa totale
        const customerOrders = OrdersModule.getAllOrders('all').filter(o => o.customerId === customerId);

        customer.totalOrders = customerOrders.length;
        customer.totalSpent = customerOrders.reduce((sum, order) => {
            return sum + (order.totalAmount || 0);
        }, 0);

        CustomersModule.saveCustomers();
    },

    compareOrders(oldItems, newItems) {
        const toAdd = [];
        const toRemove = [];

        // Trova prodotti aggiunti
        newItems.forEach(newItem => {
            const oldItem = oldItems.find(oi => oi.productId === newItem.productId);
            if (!oldItem) {
                toAdd.push(newItem);
            } else if (newItem.quantity > oldItem.quantity) {
                toAdd.push({
                    ...newItem,
                    quantity: newItem.quantity - oldItem.quantity
                });
            }
        });

        // Trova prodotti rimossi
        oldItems.forEach(oldItem => {
            const newItem = newItems.find(ni => ni.productId === oldItem.productId);
            if (!newItem) {
                toRemove.push(oldItem);
            } else if (newItem.quantity < oldItem.quantity) {
                toRemove.push({
                    ...oldItem,
                    quantity: oldItem.quantity - newItem.quantity
                });
            }
        });

        return { toAdd, toRemove };
    },


    editOrder(orderId) {
        const order = OrdersModule.getOrderById(orderId);
        if (!order) return;

        // Blocca modifica ordini consegnati
        if (order.status === 'delivered') {
            Utils.showToast("⛔ Ordine già consegnato, non modificabile", "error");
            return;
        }

        // ✅ SALVA COPIA ORDINE ORIGINALE per confronto
        this.originalOrder = JSON.parse(JSON.stringify(order));

        this.editingOrderId = orderId;
        this.editingCartIndex = null;
        const quantitaAperta = document.getElementById('quick-quantity-modal');
        if (quantitaAperta) quantitaAperta.remove();
        this.openModal('new-order-modal');

        // Popola ricerca clienti
        this.populateCustomersList();

        // Imposta cliente selezionato
        const customer = CustomersModule.getCustomerById(order.customerId);
        if (customer) {
            document.getElementById('order-customer-search').value = `${customer.firstName} ${customer.lastName}`;
            document.getElementById('order-customer').value = order.customerId;
            document.getElementById('order-customer-list').classList.add('hidden');
        }

        // Imposta dati ordine
        document.getElementById('order-delivery-date').value = order.deliveryDate;
        document.getElementById('order-delivery-time').value = order.deliveryTime || '';
        document.getElementById('order-delivery-period').value = order.deliveryTime ? '' : (order.deliveryPeriod || '');
        this.mostraFascia();
        document.getElementById('order-notes').value = order.notes || '';
        this.mostraNoteVelociOrdine();
        document.getElementById('order-deposit').value = order.deposit || '';
        document.getElementById('order-deposit-paid').checked = order.depositPaid || false;

        // Popola carrello con prodotti esistenti
        this.orderItems = order.items.map(item => ({
            productId: item.productId,
            quantity: item.quantity,
            unit: item.unit,
            mode: item.mode,
            price: item.price,
            prepared: item.prepared || false,
            ...(item.note ? { note: item.note } : {})
        }));

        // Mostra prodotti nel carrello
        this.displayCartItems();
        this.updateOrderTotal();

        // Altre opzioni: aperte solo se ci sono note o acconto già inseriti
        const altre = document.getElementById('order-altre-opzioni');
        if (altre) altre.open = !!(order.notes || order.deposit > 0 || order.depositPaid);
        document.querySelectorAll('#new-order-modal .campo-errore').forEach(e => e.classList.remove('campo-errore'));
        this.mostraPiuOrdinati();

        // Cambia titolo modal
        const modalTitle = document.querySelector('#new-order-modal h3');
        if (modalTitle) {
            modalTitle.textContent = '✏️ Modifica Ordine';
        }
    },

    deleteOrder(orderId) {
        // PRIMA prendi l'ordine per sapere il cliente
        const order = OrdersModule.getOrderById(orderId);

        if (OrdersModule.deleteOrder(orderId)) {
            this.loadOrders();
            this.loadDashboard(); // Aggiorna dashboard

            // Aggiorna stats cliente
            if (order && order.customerId) {
                this.updateCustomerStats(order.customerId);
            }

            // Avvisa il cliente su WhatsApp (non per ordini già consegnati)
            if (order && order.status !== 'delivered') {
                const customer = CustomersModule.getCustomerById(order.customerId);
                if (customer && customer.phone) {
                    WhatsAppModule.chiediInvio(
                        '🗑️ Ordine cancellato!\n\nAvvisare il cliente su WhatsApp?',
                        () => WhatsAppModule.sendOrderCancelled(order)
                    );
                }
            }

            return true;
        }

        return false;
    },

    markOrderAsReady(orderId) {
        const order = OrdersModule.getOrderById(orderId);

        if (!order) {
            Utils.showToast("❌ Ordine non trovato", "error");
            return;
        }

        // Controlla se tutti gli item sono preparati
        const allPrepared = order.items.every(item => item.prepared);

        if (!allPrepared) {
            const unprepared = order.items.filter(item => !item.prepared).length;

            if (!confirm(
                `⚠️ ATTENZIONE\n\n` +
                `Ci sono ancora ${unprepared} prodotto/i NON preparato/i.\n\n` +
                `Segnare l'ordine come PRONTO segnerà automaticamente\n` +
                `tutti i prodotti come preparati.\n\n` +
                `Vuoi continuare?`
            )) {
                return;
            }

            // Segna automaticamente tutti gli item come preparati
            order.items.forEach((item, idx) => {
                if (!item.prepared) {
                    OrdersModule.markItemPrepared(orderId, idx);
                }
            });
        }

        // Cambia stato a ready
        OrdersModule.changeOrderStatus(orderId, 'ready');

        // Aggiorna tutto
        this.loadOrders();
        this.loadDashboard();
        this.loadPreparation();

        Utils.showToast("✅ Ordine pronto e prodotti preparati!", "success");
    },

    async deleteAllOrders() {
        if (!this.richiediPassword('eliminare TUTTI gli ordini')) return;

        const confirm1 = confirm("⚠️ ATTENZIONE!\n\nVuoi eliminare TUTTI gli ordini?\n\nQuesta azione è IRREVERSIBILE!");
        if (!confirm1) return;

        const confirm2 = confirm("Sei ASSOLUTAMENTE sicuro?\n\nDigita OK per confermare");
        if (!confirm2) return;

        const confirm3 = prompt("Scrivi DELETE in maiuscolo per confermare:");
        if (confirm3 !== "DELETE") {
            Utils.showToast("❌ Cancellazione annullata", "error");
            return;
        }

        // Li segna tutti come eliminati (non li toglie davvero, così l'altro dispositivo li nasconde)
        const adesso = new Date().toISOString();
        OrdersModule.orders.forEach(o => {
            if (!o.deleted) {
                o.deleted = true;
                o.deletedAt = adesso;
                o.updatedAt = adesso;
            }
        });
        await OrdersModule.saveOrders();

        this.loadOrders();
        Utils.showToast("✅ Tutti gli ordini eliminati", "success");
    },

    undoDelivery(orderId) {
        if (!confirm("⚠️ Annullare la consegna e riportare l'ordine a 'Pronto'?")) return;

        const order = OrdersModule.getOrderById(orderId);
        if (!order || order.status !== 'delivered') {
            Utils.showToast("⚠️ L'ordine non risulta consegnato", "warning");
            this.loadOrders();
            return;
        }

        OrdersModule.changeOrderStatus(orderId, 'ready');

        // Toglie SOLO i bollini che questa consegna aveva dato (se ne aveva dati)
        if (order.customerId && FidelityModule) {
            const fidelity = FidelityModule.getFidelityCustomer(order.customerId);
            if (fidelity) {
                const daTogliere = (fidelity.history || []).filter(h =>
                    h.type === 'earned' && h.orderId === orderId && !h.annullato
                );
                const stampsToRemove = daTogliere.reduce((tot, h) => tot + (h.stamps || 0), 0);

                if (stampsToRemove > 0) {
                    const bolliniPrima = fidelity.stamps;
                    daTogliere.forEach(h => { h.annullato = true; });

                    FidelityModule.removeStamps(order.customerId, stampsToRemove, `Consegna ordine ${order.orderNumber || ''} annullata`);
                    fidelity.totalStamps = Math.max(0, fidelity.totalStamps - stampsToRemove);
                    fidelity.updatedAt = new Date().toISOString();
                    FidelityModule.saveFidelity();

                    if (stampsToRemove > bolliniPrima) {
                        Utils.showToast("⚠️ Con questa consegna era stato sbloccato un premio: controllalo a mano nei premi del cliente", "warning", 7000);
                    }
                }
            }
        }

        this.loadOrders();
        Utils.showToast("↩️ Consegna annullata", "success");
    },

    viewOrderDetails(orderId) {
        console.log("👁️ Visualizza ordine:", orderId);

        const order = OrdersModule.formatOrderDetails(orderId);
        if (!order) {
            Utils.showToast("Ordine non trovato", "error");
            return;
        }

        const statusColors = {
            prepare: "bg-blue-500",
            assemble: "bg-amber-500",
            ready: "bg-green-500",
            delivered: "bg-gray-500",
            cancelled: "bg-red-500"
        };

        const statusNames = {
            prepare: "Da preparare",
            assemble: "Da assemblare",
            ready: "Pronto",
            delivered: "Consegnato",
            cancelled: "Annullato"
        };

        const faseOrdine = OrdersModule.fase(order);
        const statusColor = statusColors[faseOrdine] || "bg-gray-500";
        const statusName = statusNames[faseOrdine] || order.status;

        const content = document.getElementById('order-details-content');
        content.innerHTML = `
        <!-- Header Colorato con Numero Ordine e Stato -->
        <div class="${statusColor} text-white p-4 rounded-lg mb-4 -mt-2 -mx-2">
            <div class="flex justify-between items-center">
                <div>
                    <h3 class="text-2xl font-bold">📦 Ordine #${order.orderNumber || 'N/A'}</h3>
                    <p class="text-sm opacity-90 mt-1">Creato: ${Utils.formatDateTime(order.createdAt)}</p>
                </div>
                <div class="text-right">
                    <span class="bg-white bg-opacity-30 px-3 py-1 rounded-full text-sm font-bold">${statusName}</span>
                </div>
            </div>
        </div>

        <!-- Info Cliente -->
        <div class="bg-blue-50 border-l-4 border-blue-500 p-4 rounded mb-4">
            <h4 class="font-bold text-blue-800 mb-2">👤 Cliente</h4>
            <p class="text-sm mb-1"><strong>Nome:</strong> ${order.customerName}</p>
            ${order.customerPhone ? `<p class="text-sm mb-1"><strong>📞 Telefono:</strong> ${order.customerPhone}</p>` : ''}
        </div>

        <!-- Info Consegna -->
        <div class="bg-green-50 border-l-4 border-green-500 p-4 rounded mb-4">
            <h4 class="font-bold text-green-800 mb-2">📅 Consegna</h4>
            <p class="text-sm mb-1">
                <strong>Data:</strong> ${order.deliveryDate ? Utils.formatDateWithDay(order.deliveryDate) : 'Non specificata'}
            </p>
            ${order.deliveryTime ? `<p class="text-sm"><strong>⏰ Ora:</strong> ${order.deliveryTime}</p>` : (order.deliveryPeriod ? `<p class="text-sm"><strong>⏰ Fascia:</strong> ${order.deliveryPeriod === 'mattina' ? '🌅 Mattina' : '🌇 Pomeriggio'}</p>` : '')}
        </div>

        <!-- Prodotti -->
        <div class="bg-white border rounded-lg mb-4 overflow-hidden">
            <div class="bg-gray-100 px-4 py-2 border-b">
                <h4 class="font-bold text-gray-800">📋 Prodotti</h4>
            </div>
            <div class="divide-y">
                ${order.items.map(item => {
            const bagsData = app.getBagsData(order.id, item.productId);
            const checkedCount = bagsData.checked.filter(c => c).length;

            return `
                    <div class="p-3 hover:bg-gray-50">
                        <div class="flex justify-between items-center">
                            <div class="flex-1">
                                <p class="font-medium text-gray-800">${item.productName}</p>
                                <p class="text-sm text-gray-600">Quantità: ${item.quantity} ${item.unit || 'kg'}</p>
                                ${this.htmlVaschetteBadge(item)}
                                ${this.htmlNotaProdotto(item)}
                                ${bagsData.total > 0 ? `
                                    <div class="mt-2 bg-blue-50 rounded p-2">
                                        <p class="text-xs font-bold text-blue-800 mb-1">📦 Sacchetti:</p>
                                        <div class="flex gap-1 flex-wrap">
                                            ${bagsData.checked.map((checked, idx) => `
                                                <span class="text-lg">${checked ? '✅' : '☐'}</span>
                                            `).join('')}
                                        </div>
                                        <p class="text-xs mt-1 ${checkedCount === bagsData.total ? 'text-green-600 font-bold' : 'text-gray-600'}">
                                            ${checkedCount}/${bagsData.total} pronti
                                        </p>
                                    </div>
                                ` : ''}
                            </div>
                            <div class="text-right">
                                <p class="font-bold text-gray-800">${Utils.formatPrice(item.price * item.quantity)}</p>
                                <p class="text-xs text-gray-500">${Utils.formatPrice(item.price)}/${item.unit || 'kg'}</p>
                            </div>
                        </div>
                    </div>
                `;
        }).join('')}
            </div>
        </div>

        <!-- Totale -->
        <div class="bg-gradient-to-r from-blue-500 to-blue-600 text-white p-4 rounded-lg mb-4">
            <div class="flex justify-between items-center">
                <span class="text-lg font-bold">💰 TOTALE</span>
                <span class="text-3xl font-bold">${Utils.formatPrice(order.totalAmount)}</span>
            </div>
            ${order.deposit > 0 ? `
                <div class="mt-3 pt-3 border-t border-white border-opacity-30">
                    <div class="flex justify-between text-sm mb-1">
                        <span>Acconto:</span>
                        <span class="font-bold">${Utils.formatPrice(order.deposit)}</span>
                    </div>
                    <div class="flex justify-between text-sm">
                        <span>Residuo:</span>
                        <span class="font-bold">${Utils.formatPrice(order.totalAmount - order.deposit)}</span>
                    </div>
                    <div class="mt-2 text-center">
                        <span class="px-3 py-1 rounded-full text-xs font-bold ${order.depositPaid ? 'bg-green-500' : 'bg-yellow-500'} bg-opacity-80">
                            ${order.depositPaid ? '✓ Acconto Ricevuto' : '⚠️ Acconto da Ricevere'}
                        </span>
                    </div>
                </div>
            ` : ''}
        </div>

        <!-- Note (se presenti) -->
        ${this.htmlNotaOrdine(order)}

        <!-- Pulsanti Azione -->
        ${order.status !== 'delivered' ? `
            <div class="flex gap-2 mt-4">
                <button onclick="app.closeModal('order-details-modal'); app.editOrder('${order.id}')" 
                    class="flex-1 bg-blue-600 text-white px-4 py-3 rounded-lg hover:bg-blue-700 font-bold">
                    ✏️ Modifica
                </button>
                <button onclick="if(app.deleteOrder('${order.id}')) { app.closeModal('order-details-modal'); }" 
                    class="bg-red-600 text-white px-4 py-3 rounded-lg hover:bg-red-700 font-bold">
                    🗑️
                </button>
            </div>
        ` : ''}
    `;

        this.openModal('order-details-modal');
    },

    loadCustomers() {
        console.log("👥 Caricamento clienti...");
        const customers = CustomersModule.getAllCustomers('name');
        this.displayCustomers(customers);
        this.updateCustomersStats();
    },

    updateCustomersStats() {
        const customers = CustomersModule.getAllCustomers();
        const withOrders = customers.filter(c => c.totalOrders > 0).length;
        const fidelity = FidelityModule.lista().length;
        const totalRevenue = customers.reduce((sum, c) => sum + (c.totalSpent || 0), 0);

        this.updateElement('customers-stat-total', customers.length);
        this.updateElement('customers-stat-with-orders', withOrders);
        this.updateElement('customers-stat-fidelity', fidelity);
        this.updateElement('customers-stat-revenue', Utils.formatPrice(totalRevenue));
    },

    // Ricerca cliente "furba": nome e cognome in qualsiasi ordine, telefono (anche con spazi o +39), email
    clienteCorrisponde(c, query) {
        const testo = `${c.firstName || ''} ${c.lastName || ''} ${c.email || ''}`.toLowerCase();
        const tel = (c.phone || '').replace(/[\s.\-()]/g, '');
        return query.toLowerCase().split(/\s+/).filter(Boolean).every(p => {
            const pTel = p.replace(/[.\-()]/g, '');
            return testo.includes(p) || (pTel && tel.includes(pTel));
        });
    },

    searchCustomers() {
        const query = document.getElementById('customer-search').value.toLowerCase();
        const customers = CustomersModule.getAllCustomers('name');

        if (!query) {
            this.displayCustomers(customers);
            return;
        }

        const filtered = customers.filter(c => this.clienteCorrisponde(c, query));

        this.displayCustomers(filtered);
    },

    filterCustomers(type) {
        document.querySelectorAll('.filter-btn').forEach(btn => {
            btn.classList.remove('active', 'bg-blue-600', 'text-white');
            btn.classList.add('bg-gray-200');
        });

        const activeBtn = document.querySelector(`[data-filter="${type}"]`);
        if (activeBtn) {
            activeBtn.classList.add('active', 'bg-blue-600', 'text-white');
            activeBtn.classList.remove('bg-gray-200');
        }

        let customers = CustomersModule.getAllCustomers('name');

        switch (type) {
            case 'top':
                customers = customers
                    .sort((a, b) => (b.totalSpent || 0) - (a.totalSpent || 0))
                    .slice(0, 10);
                break;
            case 'with-orders':
                customers = customers.filter(c => c.totalOrders > 0);
                break;
            case 'fidelity':
                const fidelityIds = FidelityModule.lista().map(fc => fc.customerId);
                customers = customers.filter(c => fidelityIds.includes(c.id));
                break;
            case 'recent':
                const monthAgo = new Date();
                monthAgo.setMonth(monthAgo.getMonth() - 1);
                customers = customers.filter(c => new Date(c.createdAt) > monthAgo);
                break;
        }

        this.displayCustomers(customers);
    },

    displayCustomers(customers) {
        const container = document.getElementById('customers-list');
        if (!container) return;

        if (customers.length === 0) {
            container.innerHTML = '<p class="text-gray-500 text-center py-8 col-span-full">Nessun cliente</p>';
            return;
        }

        container.innerHTML = customers.map(c => {
            const fidelityCustomer = FidelityModule.getFidelityCustomer(c.id);
            const hasAvailableRewards = fidelityCustomer ? FidelityModule.getAvailableRewards(c.id).length > 0 : false;
            const stamps = fidelityCustomer ? fidelityCustomer.stamps : 0;
            const totalStamps = fidelityCustomer ? fidelityCustomer.totalStamps : 0;
            const isTop = totalStamps >= 20; // Top se ha completato almeno 2 tessere (20 bollini)
            const availableCoupons = (c.coupons || []).filter(coup => !coup.used && !coup.expired).length;

            return `
                <div class="bg-white p-5 rounded-xl shadow-lg hover:shadow-xl transition border-2 border-gray-100">
                    
                    <!-- Header con Nome e Badge -->
                    <div class="flex justify-between items-start mb-3">
                        <h3 class="font-bold text-lg cursor-pointer" onclick="app.viewCustomerDetails('${c.id}')">${c.firstName} ${c.lastName}</h3>
                        <div class="flex gap-1">
                            ${c.inWhatsAppGroup ? '<span class="bg-green-500 text-white text-xs px-2 py-1 rounded-full">💬</span>' : ''}
                            ${hasAvailableRewards ? '<span class="bg-purple-500 text-white text-xs px-2 py-1 rounded-full">🎁</span>' : ''}
                            ${availableCoupons > 0 ? '<span class="bg-orange-500 text-white text-xs px-2 py-1 rounded-full">🎫</span>' : ''}
                            ${isTop ? '<span class="bg-yellow-500 text-white text-xs px-2 py-1 rounded-full">👑</span>' : ''}
                        </div>
                    </div>
                    
                    <!-- Info Contatto -->
                    <div class="text-sm text-gray-600 space-y-1 mb-3 cursor-pointer" onclick="app.viewCustomerDetails('${c.id}')">
                        ${c.phone ? `<p>📞 ${c.phone}</p>` : ''}
                        ${c.email ? `<p class="text-xs">📧 ${c.email}</p>` : ''}
                    </div>
                    
                    <!-- Statistiche CON BOLLINI -->
                    <div class="grid grid-cols-3 gap-2 pt-3 border-t border-gray-200 mb-3 cursor-pointer" onclick="app.viewCustomerDetails('${c.id}')">
                        <div class="text-center bg-blue-50 rounded-lg p-2">
                            <p class="text-xs text-gray-600">Ordini</p>
                            <p class="text-xl font-bold text-blue-600">${c.totalOrders || 0}</p>
                        </div>
                        <div class="text-center bg-green-50 rounded-lg p-2">
                            <p class="text-xs text-gray-600">Speso</p>
                            <p class="text-lg font-bold text-green-600">${Utils.formatPrice(c.totalSpent || 0)}</p>
                        </div>
                        <div class="text-center bg-purple-50 rounded-lg p-2">
                            <p class="text-xs text-gray-600">Bollini</p>
                            <p class="text-xl font-bold text-purple-600">${stamps} ⭐</p>
                        </div>
                    </div>
                    
                    <!-- Data Registrazione e Bottone Elimina -->
                    <div class="flex justify-between items-center">
                        <p class="text-xs text-gray-400">📅 ${Utils.formatDate(c.createdAt)}</p>
                        <button onclick="event.stopPropagation(); app.deleteCustomer('${c.id}')" 
                                class="bg-red-500 text-white px-3 py-1 rounded-lg hover:bg-red-600 text-sm font-bold">
                            🗑️
                        </button>
                    </div>
                </div>
            `;
        }).join('');
    },

    openNewCustomerModal() {
        this.editingCustomerId = null; // Reset per nuova creazione
        this.openModal('new-customer-modal');

        // Reset campi
        document.getElementById('customer-firstname').value = '';
        document.getElementById('customer-lastname').value = '';
        document.getElementById('customer-phone').value = '+39 ';
        document.getElementById('customer-email').value = '';
        document.getElementById('customer-address').value = '';

        // Messaggio di benvenuto: solo per i clienti nuovi, spuntato di default
        const boxBenvenuto = document.getElementById('customer-benvenuto-box');
        if (boxBenvenuto) boxBenvenuto.classList.remove('hidden');
        const spunta = document.getElementById('customer-benvenuto');
        if (spunta) spunta.checked = true;
        const altri = document.getElementById('customer-altri-dati');
        if (altri) altri.open = false;
        this.controllaDuplicatoCliente();

        // Reset titolo
        const modalTitle = document.querySelector('#new-customer-modal h3');
        if (modalTitle) {
            modalTitle.textContent = '👤 Nuovo Cliente';
        }
    },

    viewCustomerDetails(customerId) {
        const customer = CustomersModule.getCustomerById(customerId);
        if (!customer) return;

        // Apri modal e riempi con dati esistenti
        this.openModal('new-customer-modal');

        document.getElementById('customer-firstname').value = customer.firstName || '';
        document.getElementById('customer-lastname').value = customer.lastName || '';
        document.getElementById('customer-phone').value = customer.phone || '';
        document.getElementById('customer-email').value = customer.email || '';
        document.getElementById('customer-address').value = customer.address || '';

        // In modifica: niente messaggio di benvenuto; email/indirizzo aperti se già compilati
        const boxBenvenuto = document.getElementById('customer-benvenuto-box');
        if (boxBenvenuto) boxBenvenuto.classList.add('hidden');
        const altri = document.getElementById('customer-altri-dati');
        if (altri) altri.open = !!(customer.email || customer.address);
        this.editingCustomerId = customerId;
        this.controllaDuplicatoCliente();

        // Cambia titolo modal
        const modalTitle = document.querySelector('#new-customer-modal h3');
        if (modalTitle) {
            modalTitle.textContent = `Modifica: ${customer.firstName} ${customer.lastName}`;
        }

        // Salva ID per update
        this.editingCustomerId = customerId;
    },

    saveCustomer(event) {
        event.preventDefault();

        const data = {
            firstName: document.getElementById('customer-firstname').value.trim(),
            lastName: document.getElementById('customer-lastname').value.trim(),
            phone: this.normalizzaTelefono(document.getElementById('customer-phone').value),
            email: document.getElementById('customer-email').value,
            address: document.getElementById('customer-address').value
        };

        // ✅ VALIDAZIONE: Almeno uno tra nome e cognome
        if (!data.firstName && !data.lastName) {
            Utils.showToast("❌ Inserisci almeno Nome o Cognome", "error");
            return;
        }

        // MODIFICA o CREA
        if (this.editingCustomerId) {
            // MODIFICA esistente
            CustomersModule.updateCustomer(this.editingCustomerId, data);
            this.editingCustomerId = null;
            this.closeModal('new-customer-modal');
            this.loadCustomers();
            this.loadDashboard();
            Utils.showToast("✅ Cliente modificato!", "success");
        } else {
            // CREA nuovo
            const doppio = this.trovaDuplicatoCliente({ phone: data.phone, firstName: data.firstName, lastName: data.lastName });
            if (doppio && !confirm(`${this.testoDuplicato(doppio)}\n\nCreare un nuovo cliente comunque?`)) {
                return;
            }
            const mandaBenvenuto = !!(document.getElementById('customer-benvenuto') || {}).checked;

            const newCustomer = CustomersModule.addCustomer(data);

            if (!newCustomer) {
                // addCustomer ha già mostrato l'errore (duplicato)
                return;
            }

            this.closeModal('new-customer-modal');
            this.loadCustomers();
            this.loadDashboard();

            // Messaggio di benvenuto Fidelity (se la casella era spuntata e c'è un numero)
            if (mandaBenvenuto && newCustomer.phone) {
                WhatsAppModule.sendWelcomeMessage(newCustomer);
            }
        }
    },

    deleteCustomer(customerId) {
        // Controlla se ha ordini attivi
        const hasOrders = OrdersModule.getAllOrders('recent').some(o =>
            o.customerId === customerId && o.status !== 'delivered' && o.status !== 'cancelled'
        );

        if (hasOrders) {
            Utils.showToast("⛔ Impossibile eliminare: cliente ha ordini attivi", "error");
            return;
        }

        if (confirm("Eliminare questo cliente? Questa azione è irreversibile.")) {
            if (CustomersModule.deleteCustomer(customerId)) {
                this.loadCustomers();
                this.loadDashboard();
            }
        }
    },

    loadProducts() {
        console.log("🍝 Caricamento prodotti...");
        this.displayProductsByCategory();
        this.updateProductsStats();
        this.populateCategoryFilters();
    },

    // ✅ SCANSIONE E GESTIONE DUPLICATI
    scanForDuplicateProducts() {
        const duplicates = ProductsModule.findExistingDuplicates();

        if (duplicates.length === 0) {
            Utils.showToast("✅ Nessun duplicato trovato!", "success");
            return;
        }

        // Crea modal con duplicati
        this.showDuplicatesModal(duplicates);
    },

    showDuplicatesModal(duplicates) {
        const modal = document.createElement('div');
        modal.className = 'modal fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center p-4 z-50';
        modal.id = 'duplicates-modal';

        let html = `
        <div class="bg-white rounded-lg p-6 w-full max-w-4xl max-h-[90vh] overflow-y-auto">
            <div class="flex justify-between items-center mb-4">
                <h3 class="text-xl font-bold">⚠️ Prodotti Duplicati Trovati (${duplicates.length})</h3>
                <button onclick="app.closeModal('duplicates-modal')" class="text-gray-500 text-2xl">×</button>
            </div>
            
            <p class="text-sm text-gray-600 mb-4">
                Trovati ${duplicates.length} gruppi di prodotti con nomi duplicati.
                Puoi unirli, rinominarli o eliminarli.
            </p>
    `;

        duplicates.forEach((group, index) => {
            html += `
            <div class="bg-gray-50 rounded-lg p-4 mb-4 border-l-4 border-orange-500">
                <h4 class="font-bold mb-3">📦 "${group.products[0].name}" (${group.products.length} duplicati)</h4>
                <div class="space-y-2">
        `;

            group.products.forEach((product, pIndex) => {
                html += `
                <div class="bg-white p-3 rounded flex justify-between items-center">
                    <div class="flex-1">
                        <p class="font-medium">${product.name}</p>
                        <p class="text-sm text-gray-600">
                            €${product.price}/kg • ${product.category} • 
                            ${product.active ? '✅ Attivo' : '❌ Disattivato'}
                        </p>
                        ${product.description ? `<p class="text-xs text-gray-500 mt-1">${product.description}</p>` : ''}
                    </div>
                    <div class="flex gap-2 ml-4">
                        <button onclick="app.renameDuplicateProduct('${product.id}')" 
                            class="text-xs px-3 py-1 bg-blue-600 text-white rounded hover:bg-blue-700">
                            ✏️ Rinomina
                        </button>
                        ${pIndex > 0 ? `
                            <button onclick="app.mergeDuplicateProducts('${group.products[0].id}', '${product.id}')" 
                                class="text-xs px-3 py-1 bg-green-600 text-white rounded hover:bg-green-700">
                                ⬆️ Unisci al primo
                            </button>
                        ` : ''}
                        <button onclick="app.deleteDuplicateProduct('${product.id}')" 
                            class="text-xs px-3 py-1 bg-red-600 text-white rounded hover:bg-red-700">
                            🗑️ Elimina
                        </button>
                    </div>
                </div>
            `;
            });

            html += `
                </div>
            </div>
        `;
        });

        html += `
            <div class="flex gap-2 mt-4">
                <button onclick="app.closeModal('duplicates-modal')" 
                    class="flex-1 bg-gray-500 text-white px-4 py-2 rounded hover:bg-gray-600">
                    Chiudi
                </button>
            </div>
        </div>
    `;

        modal.innerHTML = html;
        document.body.appendChild(modal);
    },

    renameDuplicateProduct(productId) {
        const product = ProductsModule.getProductById(productId);
        if (!product) return;

        const newName = prompt(`Nuovo nome per "${product.name}":`, product.name);

        if (newName && newName.trim() && newName !== product.name) {
            ProductsModule.renameProduct(productId, newName.trim());

            // Ricarica modal
            this.closeModal('duplicates-modal');
            this.scanForDuplicateProducts();
            this.loadProducts();
        }
    },

    mergeDuplicateProducts(keepId, removeId) {
        const keep = ProductsModule.getProductById(keepId);
        const remove = ProductsModule.getProductById(removeId);

        if (!keep || !remove) return;

        if (confirm(
            `⚠️ UNISCI PRODOTTI\n\n` +
            `MANTIENI: ${keep.name} (€${keep.price}/kg)\n` +
            `ELIMINA: ${remove.name} (€${remove.price}/kg)\n\n` +
            `Tutti gli ordini con "${remove.name}" useranno "${keep.name}".\n\n` +
            `Confermi?`
        )) {
            if (ProductsModule.mergeDuplicateProducts(keepId, removeId)) {
                // Ricarica modal
                this.closeModal('duplicates-modal');
                this.scanForDuplicateProducts();
                this.loadProducts();
            }
        }
    },

    deleteDuplicateProduct(productId) {
        if (ProductsModule.deleteProduct(productId)) {
            // Ricarica modal
            this.closeModal('duplicates-modal');
            this.scanForDuplicateProducts();
            this.loadProducts();
        }
    },

    updateProductsStats() {
        const products = ProductsModule.getAllProducts();
        const active = products.filter(p => p.active).length;
        const categories = new Set(products.map(p => p.category)).size;
        const avgPrice = products.length > 0
            ? products.reduce((sum, p) => sum + p.price, 0) / products.length
            : 0;

        this.updateElement('products-stat-total', products.length);
        this.updateElement('products-stat-active', active);
        this.updateElement('products-stat-categories', categories);
        this.updateElement('products-stat-avg-price', Utils.formatPrice(avgPrice));
    },

    // Elenco prodotti: tiene conto insieme di ricerca e categoria scelta
    searchProducts() {
        this.displayProductsByCategory();
    },

    _escProd(testo) {
        return String(testo == null ? '' : testo)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    },

    populateCategoryFilters() {
        const products = ProductsModule.getAllProducts();
        const categories = [...new Set(products.map(p => p.category))].sort();
        if (this.prodFiltroCategoria && this.prodFiltroCategoria !== 'all' && !categories.includes(this.prodFiltroCategoria)) {
            this.prodFiltroCategoria = 'all';
        }
        const attiva = this.prodFiltroCategoria || 'all';

        const container = document.getElementById('category-filters');
        if (!container) return;

        const chip = (cat, testo) => {
            const on = cat === attiva;
            return `<button type="button" data-category="${this._escProd(cat)}"
                onclick="app.filterProductsByCategory(this.dataset.category)"
                class="category-filter px-4 py-2 rounded-full text-sm font-bold whitespace-nowrap flex-shrink-0"
                style="background:${on ? '#563522' : '#f6e0bb'}; color:${on ? '#fff' : '#563522'};">${testo}</button>`;
        };

        container.innerHTML = chip('all', `Tutte (${products.length})`) +
            categories.map(cat => chip(cat, `${this._escProd(cat)} (${products.filter(p => p.category === cat).length})`)).join('');
    },

    // ---- Note: riquadri ben visibili ----
    _stileNota: 'background:#fff3c4; border-left:6px solid #e08a00; border-radius:8px; padding:8px 10px; margin:6px 0; font-size:15px; font-weight:600; color:#5c3b00; line-height:1.35; white-space:pre-wrap; word-break:break-word;',
    _stileEtichettaNota: 'display:block; font-size:11px; font-weight:700; letter-spacing:.04em; color:#a45f00; margin-bottom:2px;',

    htmlNotaOrdine(order) {
        const t = ((order && order.notes) || '').trim();
        if (!t) return '';
        return `<div style="${this._stileNota}"><span style="${this._stileEtichettaNota}">📝 NOTA ORDINE</span>${this._escProd(t)}</div>`;
    },

    htmlNotaProdotto(item) {
        const t = ((item && item.note) || '').trim();
        if (!t) return '';
        return `<div style="${this._stileNota}"><span style="${this._stileEtichettaNota}">📝 NOTA SU QUESTO PRODOTTO</span>${this._escProd(t)}</div>`;
    },

    // ---- Vaschette ----
    htmlVaschetteBadge(item) {
        const n = parseInt(item && item.vaschette, 10) || 0;
        if (n <= 0) return '';
        return `<span style="display:inline-block; background:#fdf1de; color:#563522; border:1px solid #e3cfae; border-radius:6px; padding:2px 8px; font-size:13px; font-weight:700; margin-top:4px;">📦 ${n} ${n === 1 ? 'vaschetta' : 'vaschette'}</span>`;
    },

    htmlVaschetteControllo(orderId, idx, item) {
        const n = parseInt(item && item.vaschette, 10) || 0;
        const tondo = 'width:44px; height:44px; border-radius:50%; background:#f6e0bb; color:#563522; font-size:22px; font-weight:700; padding:0; min-height:44px;';
        return `<div style="display:flex; align-items:center; gap:10px; background:#fdf1de; border-radius:8px; padding:6px 10px; margin-top:6px;">
            <span style="font-size:13px; font-weight:700; color:#563522; flex:1;">📦 Vaschette</span>
            <button type="button" aria-label="Una vaschetta in meno" onclick="event.stopPropagation(); app.cambiaVaschette('${orderId}', ${idx}, -1)" style="${tondo}">−</button>
            <span style="min-width:28px; text-align:center; font-size:22px; font-weight:700; color:#563522;">${n || '–'}</span>
            <button type="button" aria-label="Una vaschetta in più" onclick="event.stopPropagation(); app.cambiaVaschette('${orderId}', ${idx}, 1)" style="${tondo}">+</button>
        </div>`;
    },

    cambiaVaschette(orderId, idx, delta) {
        const order = OrdersModule.getOrderById(orderId);
        if (!order || !order.items[idx]) return;
        const attuale = parseInt(order.items[idx].vaschette, 10) || 0;
        if (OrdersModule.impostaVaschette(orderId, idx, attuale + delta)) this.ricaricaPreparazione();
    },

    // Quante note ci sono in un ordine (generale + per prodotto)
    contaNote(order) {
        if (!order) return 0;
        let n = ((order.notes || '').trim()) ? 1 : 0;
        (order.items || []).forEach(i => { if ((i.note || '').trim()) n++; });
        return n;
    },

    // Note usate più spesso (dagli ordini già fatti). Si costruiscono da sole, niente da configurare.
    _contaFrasi(frasi, max) {
        const mappa = new Map();
        frasi.forEach(f => {
            const testo = String(f || '').trim();
            if (!testo) return;
            const k = testo.toLowerCase();
            const e = mappa.get(k) || { testo, n: 0 };
            e.n++;
            mappa.set(k, e);
        });
        return [...mappa.values()].sort((a, b) => b.n - a.n || a.testo.localeCompare(b.testo)).slice(0, max);
    },

    noteFrequentiProdotto(productId, max = 4) {
        const ordini = OrdersModule.orders.filter(o => !o.deleted);
        const dagliItem = [];
        ordini.forEach(o => (o.items || []).forEach(i => { if (i.productId === productId && i.note) dagliItem.push(i.note); }));
        let risultato = this._contaFrasi(dagliItem, max).map(e => e.testo);

        if (risultato.length < max) {
            // Aiuto iniziale: note generali degli ordini che nominano il prodotto (es. "lunghezza sfoglia lasagne")
            const prodotto = ProductsModule.getProductById(productId);
            const parole = String((prodotto && prodotto.name) || '').toLowerCase().split(/[^a-zà-ú0-9]+/).filter(w => w.length >= 4);
            if (parole.length) {
                const generali = [];
                ordini.forEach(o => String(o.notes || '').split('\n').forEach(riga => {
                    const r = riga.trim();
                    if (r && parole.some(w => r.toLowerCase().includes(w))) generali.push(r);
                }));
                this._contaFrasi(generali, max).forEach(e => {
                    if (risultato.length < max && !risultato.some(x => x.toLowerCase() === e.testo.toLowerCase())) risultato.push(e.testo);
                });
            }
        }
        return risultato;
    },

    noteFrequentiOrdine(max = 5) {
        const frasi = [];
        OrdersModule.orders.filter(o => !o.deleted).forEach(o =>
            String(o.notes || '').split('\n').forEach(r => { if (r.trim()) frasi.push(r.trim()); }));
        // Solo quelle usate almeno 2 volte, così non si riempie di note uniche
        return this._contaFrasi(frasi, 50).filter(e => e.n >= 2).slice(0, max).map(e => e.testo);
    },

    htmlChipNote(note, azione) {
        return note.map(t => `<button type="button" data-nota="${this._escProd(t)}" onclick="${azione}(this)"
            class="px-3 py-2 rounded-full text-sm font-bold mr-2 mt-2" style="background:#f6e0bb; color:#563522; min-height:0;">${this._escProd(t)}</button>`).join('');
    },

    // Tocco su una nota veloce: aggiunge (o toglie) il testo nel campo
    toccaNotaProdotto(btn) {
        const campo = document.getElementById('quick-note');
        if (!campo) return;
        const t = btn.dataset.nota;
        const attuali = campo.value.split(',').map(x => x.trim()).filter(Boolean);
        const i = attuali.findIndex(x => x.toLowerCase() === t.toLowerCase());
        if (i >= 0) attuali.splice(i, 1); else attuali.push(t);
        campo.value = attuali.join(', ');
        this.evidenziaChipNote('quick-note', 'quick-note-chips', ',');
    },

    toccaNotaOrdine(btn) {
        const campo = document.getElementById('order-notes');
        if (!campo) return;
        const t = btn.dataset.nota;
        const righe = campo.value.split('\n').map(x => x.trim()).filter(Boolean);
        const i = righe.findIndex(x => x.toLowerCase() === t.toLowerCase());
        if (i >= 0) righe.splice(i, 1); else righe.push(t);
        campo.value = righe.join('\n');
        this.evidenziaChipNote('order-notes', 'order-notes-chips', '\n');
    },

    evidenziaChipNote(idCampo, idChips, separatore) {
        const campo = document.getElementById(idCampo);
        const box = document.getElementById(idChips);
        if (!campo || !box) return;
        const usate = campo.value.split(separatore).map(x => x.trim().toLowerCase()).filter(Boolean);
        box.querySelectorAll('button[data-nota]').forEach(b => {
            const on = usate.includes(b.dataset.nota.toLowerCase());
            b.style.background = on ? '#563522' : '#f6e0bb';
            b.style.color = on ? '#fff' : '#563522';
        });
    },

    mostraNoteVelociOrdine() {
        const box = document.getElementById('order-notes-chips');
        if (!box) return;
        const note = this.noteFrequentiOrdine();
        box.innerHTML = note.length
            ? `<p class="text-xs text-gray-500 mt-2">Note usate spesso, tocca per aggiungere:</p>${this.htmlChipNote(note, 'app.toccaNotaOrdine')}`
            : '';
        this.evidenziaChipNote('order-notes', 'order-notes-chips', '\n');
    },

    ricordaCategoriaProdotti(el) {
        if (!this.prodCategorieAperte) this.prodCategorieAperte = new Set();
        const nome = el.dataset.cat;
        if (el.open) this.prodCategorieAperte.add(nome); else this.prodCategorieAperte.delete(nome);
    },

    displayProductsByCategory() {
        const container = document.getElementById('products-by-category');
        if (!container) return;

        const tutti = ProductsModule.getAllProducts();
        if (tutti.length === 0) {
            container.innerHTML = '<p class="text-gray-500 text-center py-8">Nessun prodotto</p>';
            return;
        }

        const input = document.getElementById('product-search');
        const query = input ? input.value.toLowerCase().trim() : '';
        const filtro = this.prodFiltroCategoria || 'all';
        // attivi per primi, quelli non attivi in fondo (l'ordine alfabetico resta)
        const ordina = lista => [...lista.filter(p => p.active), ...lista.filter(p => !p.active)];

        let lista = tutti;
        if (filtro !== 'all') lista = lista.filter(p => p.category === filtro);
        if (query) {
            lista = lista.filter(p =>
                p.name.toLowerCase().includes(query) ||
                p.category.toLowerCase().includes(query) ||
                (p.description && p.description.toLowerCase().includes(query))
            );
        }

        if (query || filtro !== 'all') {
            if (lista.length === 0) {
                container.innerHTML = '<p class="text-gray-500 text-center py-8">Nessun prodotto trovato</p>';
                return;
            }
            const titolo = query ? `🔍 Risultati (${lista.length})` : `${this._escProd(filtro)} (${lista.length})`;
            container.innerHTML = `
                <h3 class="text-lg font-bold mt-3" style="color:#563522;">${titolo}</h3>
                ${ordina(lista).map(p => this.renderProductCard(p)).join('')}`;
            return;
        }

        if (!this.prodCategorieAperte) this.prodCategorieAperte = new Set();
        const categorie = [...new Set(tutti.map(p => p.category))].sort();
        container.innerHTML = categorie.map(cat => {
            const dellaCat = ordina(tutti.filter(p => p.category === cat));
            const aperta = this.prodCategorieAperte.has(cat) ? 'open' : '';
            return `
            <details ${aperta} data-cat="${this._escProd(cat)}" ontoggle="app.ricordaCategoriaProdotti(this)" class="mt-3">
                <summary class="flex items-center justify-between rounded-xl px-4 py-3 font-bold cursor-pointer" style="background:#f6e0bb; color:#563522;">
                    <span>${this._escProd(cat)} <span class="text-sm font-normal" style="color:#8b6f47;">(${dellaCat.length})</span></span>
                    <span>▾</span>
                </summary>
                <div>${dellaCat.map(p => this.renderProductCard(p)).join('')}</div>
            </details>`;
        }).join('');
    },

    // Una riga dell'elenco: tocchi il nome per modificare il prodotto, il prezzo per cambiarlo subito, l'interruttore lo attiva/disattiva
    renderProductCard(product) {
        const attivo = !!product.active;
        let modo = '';
        if (product.mode === 'weight') modo = 'Peso medio' + (product.averageWeight ? ` · ${product.averageWeight} kg` : '');
        else if (product.mode === 'kg') modo = 'Kg diretti';
        else if (product.mode === 'pieces') modo = 'Pezzi';
        if (!attivo) modo = (modo ? modo + ' · ' : '') + 'Non attivo';

        const inModifica = this.prezzoInModifica === product.id;
        const interruttore = `
            <button type="button" role="switch" aria-checked="${attivo}" aria-label="${attivo ? 'Disattiva' : 'Attiva'} ${this._escProd(product.name)}"
                    onclick="app.toggleProductActive('${product.id}')"
                    class="relative flex-shrink-0 flex items-center justify-center" style="width:52px; background:transparent;">
                <span style="display:block; position:relative; width:46px; height:26px; border-radius:13px; background:${attivo ? '#5aa469' : '#c9c0b3'};">
                    <span style="position:absolute; top:3px; ${attivo ? 'right:3px;' : 'left:3px;'} width:20px; height:20px; border-radius:50%; background:#fff;"></span>
                </span>
            </button>`;

        const nomeEModo = `
                <span class="min-w-0 block">
                    <span class="block font-bold truncate" style="color:#563522;">${this._escProd(product.name)}</span>
                    <span class="block text-xs" style="color:#8b6f47;">${this._escProd(modo)}</span>
                </span>`;

        if (inModifica) {
            return `
        <div class="rounded-xl px-3 py-3 mt-2" style="background:#fff; border:2px solid #563522; ${attivo ? '' : 'opacity:.85;'}">
            <div class="flex items-center gap-3">
                <div class="flex-1 min-w-0">${nomeEModo}</div>
                ${interruttore}
            </div>
            <div class="flex items-center gap-2 mt-2">
                <span class="font-bold" style="color:#563522;">€</span>
                <input type="text" inputmode="decimal" id="prezzo-inline" value="${this._escProd(String(product.price).replace('.', ','))}"
                       onkeydown="if(event.key==='Enter'){app.salvaPrezzoInline('${product.id}');}else if(event.key==='Escape'){app.annullaPrezzoInline();}"
                       class="min-w-0 px-3 py-2 border-2 rounded-lg font-bold" style="width:7rem; border-color:#563522;">
                <span class="text-sm" style="color:#8b6f47;">/${this._escProd(product.unit)}</span>
                <button type="button" onclick="app.salvaPrezzoInline('${product.id}')" class="px-4 py-2 rounded-lg font-bold text-white" style="background:#5aa469;">✓ Salva</button>
                <button type="button" onclick="app.annullaPrezzoInline()" class="px-3 py-2 rounded-lg font-bold" style="background:#e5dccd; color:#563522;">✕</button>
            </div>
        </div>`;
        }

        return `
        <div class="flex items-center gap-2 rounded-xl px-3 py-2 mt-2"
             style="background:#fff; border:1px solid #f0dcc0; ${attivo ? '' : 'opacity:.55;'}">
            <button type="button" onclick="app.editProduct('${product.id}')" class="flex-1 min-w-0 text-left">${nomeEModo}</button>
            <button type="button" onclick="app.modificaPrezzo('${product.id}')" aria-label="Cambia prezzo di ${this._escProd(product.name)}"
                    class="whitespace-nowrap font-bold text-right rounded-lg px-2" style="color:#563522; background:#fdf1de; border:1px solid #e3cfae;">
                ${Utils.formatPrice(product.price)}<span class="block text-xs font-normal" style="color:#8b6f47;">/${this._escProd(product.unit)} ✎</span>
            </button>
            ${interruttore}
        </div>`;
    },

    // Cambio veloce del prezzo, senza aprire il prodotto
    modificaPrezzo(productId) {
        this.prezzoInModifica = productId;
        this.displayProductsByCategory();
        const campo = document.getElementById('prezzo-inline');
        if (campo) { campo.focus(); campo.select(); }
    },

    annullaPrezzoInline() {
        this.prezzoInModifica = null;
        this.displayProductsByCategory();
    },

    salvaPrezzoInline(productId) {
        const campo = document.getElementById('prezzo-inline');
        if (!campo) return;
        const nuovo = parseFloat(String(campo.value).trim().replace(',', '.'));
        if (!isFinite(nuovo) || nuovo <= 0) {
            Utils.showToast('❌ Scrivi un prezzo valido (es. 15,90)', 'error');
            return;
        }
        const prodotto = ProductsModule.getProductById(productId);
        if (prodotto && nuovo !== prodotto.price) {
            ProductsModule.updateProduct(productId, { price: nuovo });
        }
        this.prezzoInModifica = null;
        this.loadProducts();
    },

    filterProductsByCategory(category) {
        this.prodFiltroCategoria = category || 'all';
        this.populateCategoryFilters();
        this.displayProductsByCategory();
    },

    toggleProductActive(productId) {
        ProductsModule.toggleProductActive(productId);
        this.loadProducts();
    },

    openNewProductModal() {
        this.editingProductId = null; // ← RESET ID
        console.log("🆕 Nuovo prodotto"); // ← DEBUG

        this.openModal('new-product-modal');

        // Reset campi
        document.getElementById('product-name').value = '';
        document.getElementById('product-category').value = '';
        document.getElementById('product-category-custom').classList.add('hidden');
        document.getElementById('product-price').value = '';
        document.getElementById('product-unit').value = 'kg';
        document.getElementById('product-weight').value = '';
        document.getElementById('product-mode').value = '';
        document.getElementById('product-description').value = '';
        document.getElementById('product-ingredients').value = '';
        document.getElementById('product-custom-allergens').value = '';

        document.querySelectorAll('.allergen-checkbox').forEach(cb => cb.checked = false);

        this.loadCustomCategories();

        const modalTitle = document.querySelector('#new-product-modal h3');
        if (modalTitle) {
            modalTitle.textContent = '🍝 Nuovo Prodotto';
        }

        const piu = document.getElementById('product-more');
        if (piu) piu.open = false;
        const boxElimina = document.getElementById('product-delete-box');
        if (boxElimina) boxElimina.classList.add('hidden');
        this.aggiornaCampiProdotto();
    },

    // Mostra il peso medio solo se il prodotto è venduto "a peso medio" (il valore resta comunque salvato)
    aggiornaCampiProdotto() {
        const modo = document.getElementById('product-mode');
        const box = document.getElementById('product-weight-box');
        const hint = document.getElementById('product-mode-hint');
        if (!modo) return;
        if (box) box.classList.toggle('hidden', modo.value !== 'weight');
        if (hint) {
            const testi = {
                weight: 'Peso medio: peso di un pezzo × pezzi × prezzo al kg (es. ravioli da 0,3 kg).',
                pieces: 'Pezzi diretti: pezzi × prezzo (es. pasticciotto a 3,50 €).',
                kg: 'Kg diretti: kg × prezzo al kg (es. pasta sfusa).'
            };
            hint.textContent = testi[modo.value] || "Scegli come si calcola il prezzo nell'ordine.";
        }
    },

    eliminaProdottoDaModal() {
        const id = this.editingProductId;
        if (!id) return;
        if (ProductsModule.deleteProduct(id)) {
            this.editingProductId = null;
            this.closeModal('new-product-modal');
            this.loadProducts();
        }
    },

    handleCategoryChange() {
        const select = document.getElementById('product-category');
        const customInput = document.getElementById('product-category-custom');

        if (select.value === '__custom__') {
            customInput.classList.remove('hidden');
            customInput.focus();
            customInput.required = true;
        } else {
            customInput.classList.add('hidden');
            customInput.required = false;
            customInput.value = '';
        }
    },

    saveCustomCategory(category) {
        let customCategories = JSON.parse(localStorage.getItem('customProductCategories') || '[]');

        if (!customCategories.includes(category)) {
            customCategories.push(category);
            localStorage.setItem('customProductCategories', JSON.stringify(customCategories));
            Utils.showToast(`✅ Categoria "${category}" salvata!`, "success");
        }
    },

    loadCustomCategories() {
        const customCategories = JSON.parse(localStorage.getItem('customProductCategories') || '[]');
        const select = document.getElementById('product-category');

        if (!select) return;

        // Mantieni solo opzioni base
        const baseHTML = `
        <option value="">-- Seleziona --</option>
        <option value="Pasta">🍝 Pasta</option>
        <option value="Gastronomia">🍲 Gastronomia</option>
        <option value="Prodotti Forno">🥖 Prodotti Forno</option>
        <option value="Sughi">🍅 Sughi</option>
        <option value="Prodotti Rivendita">📦 Prodotti Rivendita</option>
    `;

        // Aggiungi categorie custom
        const customHTML = customCategories.map(cat =>
            `<option value="${cat}">📁 ${cat}</option>`
        ).join('');

        const addNewHTML = `<option value="__custom__">➕ Aggiungi nuova categoria...</option>`;

        select.innerHTML = baseHTML + customHTML + addNewHTML;
    },


    saveProduct(event) {
        event.preventDefault();

        console.log("💾 Salvataggio prodotto, editingProductId:", this.editingProductId);

        const name = document.getElementById('product-name').value.trim();
        let category = document.getElementById('product-category').value;
        const customCategory = document.getElementById('product-category-custom').value.trim();

        // Se categoria custom, usa quella
        if (category === '__custom__' && customCategory) {
            category = customCategory;
            this.saveCustomCategory(category);
        }

        const price = document.getElementById('product-price').value;
        const unit = document.getElementById('product-unit').value;
        const weight = document.getElementById('product-weight').value;
        const mode = document.getElementById('product-mode').value;
        const description = document.getElementById('product-description').value.trim();
        const ingredients = document.getElementById('product-ingredients').value.trim();

        // Raccogli allergeni
        const allergens = Array.from(document.querySelectorAll('.allergen-checkbox:checked'))
            .map(cb => cb.value);

        const customAllergens = document.getElementById('product-custom-allergens').value
            .split(',')
            .map(a => a.trim())
            .filter(a => a);

        const allAllergens = [...allergens, ...customAllergens];

        // Validazione
        if (!name || !category || !price || !mode) {
            Utils.showToast("❌ Compilare i campi obbligatori", "error");
            return;
        }

        // Se il peso medio non è stato cambiato, resta esattamente com'era (numero o testo)
        let pesoDaSalvare = weight || null;
        if (this.editingProductId) {
            const esistente = ProductsModule.getProductById(this.editingProductId);
            if (esistente && weight && String(esistente.averageWeight) === weight) {
                pesoDaSalvare = esistente.averageWeight;
            }
        }

        const data = {
            name,
            category,
            price,
            unit,
            averageWeight: pesoDaSalvare,
            mode,
            description,
            ingredients,
            allergens: allAllergens
        };

        // MODIFICA o CREA usando this.editingProductId
        if (this.editingProductId) {
            console.log("✏️ MODIFICA prodotto:", this.editingProductId);
            ProductsModule.updateProduct(this.editingProductId, data);
            this.editingProductId = null; // Reset
            Utils.showToast("✅ Prodotto modificato!", "success");
        } else {
            console.log("🆕 NUOVO prodotto");
            ProductsModule.addProduct(data);
        }

        this.closeModal('new-product-modal');
        this.loadProducts();
    },

    editProduct(productId) {
        const product = ProductsModule.getProductById(productId);
        if (!product) return;

        this.openModal('new-product-modal');

        // Popola campi
        const fields = {
            'product-name': product.name || '',
            'product-category': product.category || '',
            'product-price': product.price || '',
            'product-unit': product.unit || 'kg',
            'product-weight': product.averageWeight || '',
            'product-mode': product.mode || 'pieces',
            'product-description': product.description || '',
            'product-ingredients': product.ingredients || '',
            'product-custom-allergens': ''
        };

        Object.keys(fields).forEach(fieldId => {
            const field = document.getElementById(fieldId);
            if (field) {
                field.value = fields[fieldId];
            }
        });

        // Checkbox allergeni
        document.querySelectorAll('.allergen-checkbox').forEach(cb => {
            cb.checked = product.allergens && product.allergens.includes(cb.value);
        });

        // Allergeni custom
        if (product.allergens) {
            const standardAllergens = Array.from(document.querySelectorAll('.allergen-checkbox'))
                .map(cb => cb.value);
            const customAllergens = product.allergens.filter(a => !standardAllergens.includes(a));
            if (customAllergens.length > 0) {
                document.getElementById('product-custom-allergens').value = customAllergens.join(', ');
            }
        }

        // Cambia titolo modal
        const modalTitle = document.querySelector('#new-product-modal h3');
        if (modalTitle) {
            modalTitle.textContent = `Modifica: ${product.name}`;
        }

        // "Più dettagli" si apre da solo se il prodotto ha già descrizione, ingredienti o allergeni
        const piu = document.getElementById('product-more');
        if (piu) {
            piu.open = !!(product.description || product.ingredients || (product.allergens && product.allergens.length));
        }
        const boxElimina = document.getElementById('product-delete-box');
        if (boxElimina) boxElimina.classList.remove('hidden');
        this.aggiornaCampiProdotto();

        // ← IMPORTANTE: SETTA L'ID 👇
        this.editingProductId = productId;
        console.log("✏️ Editing product:", productId); // ← DEBUG
    },

    deleteProduct(productId) {
        if (ProductsModule.deleteProduct(productId)) {
            this.loadProducts();
        }
    },

    loadFidelity() {
        this.aggiornaAvvisoSospensione();
        console.log("🎁 Caricamento fidelity...");
        const fidelityList = FidelityModule.getAllFidelityCustomers();
        this.allFidelityCustomers = fidelityList;
        this.filterFidelityCustomers();
        this.aggiornaPremiHome();
    },

    filterFidelityCustomers() {
        const searchTerm = document.getElementById('fidelity-search').value.toLowerCase().trim();
        const soloPremi = !!this.fidelitySoloPremi;

        // Aspetto dei due pulsanti filtro + numero di clienti con premio
        const conPremio = (this.allFidelityCustomers || []).filter(f => FidelityModule.getAvailableRewards(f.customerId).length > 0).length;
        const bt = document.getElementById('fid-filtro-tutti');
        const bp = document.getElementById('fid-filtro-premi');
        if (bt && bp) {
            bt.style.background = soloPremi ? '#ffffff' : '#563522';
            bt.style.color = soloPremi ? '#563522' : '#ffffff';
            bp.style.background = soloPremi ? '#563522' : '#ffffff';
            bp.style.color = soloPremi ? '#ffffff' : '#563522';
            bp.textContent = `🎁 Con premio (${conPremio})`;
        }

        const filtered = (this.allFidelityCustomers || []).filter(f => {
            if (soloPremi && FidelityModule.getAvailableRewards(f.customerId).length === 0) return false;
            if (!searchTerm) return true;
            const customer = CustomersModule.getCustomerById(f.customerId);
            if (!customer) return false;
            return this.clienteCorrisponde(customer, searchTerm);
        });

        this.displayFidelityCustomers(filtered);
    },

    impostaFiltroFidelity(soloPremi) {
        this.fidelitySoloPremi = !!soloPremi;
        this.filterFidelityCustomers();
    },

    // Interruttori "Fidelity e Coupon" nelle Impostazioni
    mostraInterruttori() {
        const s = document.getElementById('imp-stamps'); const c = document.getElementById('imp-coupons');
        if (s) s.checked = SettingsModule.stampsAttivi();
        if (c) c.checked = SettingsModule.couponsAttivi();
        this.aggiornaAvvisoSospensione();
    },

    async cambiaInterruttore(campo, attivo) {
        await SettingsModule.imposta(campo, attivo);
        this.aggiornaAvvisoSospensione();
        const nome = campo === 'stampsEnabled' ? 'Raccolta bollini' : 'Coupon online';
        Utils.showToast(`${attivo ? '✅' : '⏸️'} ${nome} ${attivo ? 'attiva' : 'sospesa'}`, attivo ? 'success' : 'info');
    },

    // Striscia rossa nella scheda Fidelity quando qualcosa è sospeso
    aggiornaAvvisoSospensione() {
        const el = document.getElementById('avviso-sospensione');
        if (!el) return;
        const parti = [];
        if (!SettingsModule.stampsAttivi()) parti.push('la raccolta bollini è SOSPESA (le consegne non danno bollini)');
        if (!SettingsModule.couponsAttivi()) parti.push('i coupon online sono SOSPESI (niente coupon né messaggi automatici)');
        el.textContent = parti.length ? '⏸️ Attenzione: ' + parti.join(' · ') : '';
        el.classList.toggle('hidden', !parti.length);
    },

    // ---- Copia di sicurezza scaricabile ----
    _chiaveUltimoBackup: 'ultimaCopiaSicurezza',

    ultimaCopiaSicurezza() {
        try {
            const v = JSON.parse(localStorage.getItem(this._chiaveUltimoBackup) || 'null');
            return v && v.quando ? v : null;
        } catch (e) { return null; }
    },

    giorniDallaCopia() {
        const u = this.ultimaCopiaSicurezza();
        if (!u) return null;
        return Math.floor((Date.now() - new Date(u.quando).getTime()) / 86400000);
    },

    mostraStatoCopia() {
        const el = document.getElementById('backup-ultima');
        if (el) {
            const u = this.ultimaCopiaSicurezza();
            el.textContent = u
                ? `Ultima copia: ${new Date(u.quando).toLocaleString('it-IT', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })} · ${u.ordini} ordini, ${u.clienti} clienti`
                : 'Non hai ancora scaricato nessuna copia.';
        }
        const box = document.getElementById('home-backup');
        if (box) {
            const g = this.giorniDallaCopia();
            const rimandata = localStorage.getItem('copiaRimandataIl') === Utils.today();
            const serve = (g === null || g >= 7) && !rimandata;
            box.classList.toggle('hidden', !serve);
            if (serve) {
                box.innerHTML = `<p class="text-sm font-bold" style="color:#563522;">💾 ${g === null ? 'Non hai ancora una copia di sicurezza.' : 'L\'ultima copia di sicurezza ha ' + g + ' giorni.'}</p>
                    <div class="grid grid-cols-2 gap-2 mt-2">
                        <button type="button" onclick="app.scaricaCopiaSicurezza()" style="background:#563522; color:#fff; border-radius:8px; font-size:14px;">Scarica ora</button>
                        <button type="button" onclick="app.rimandaCopia()" style="background:#f6e0bb; color:#563522; border-radius:8px; font-size:14px;">Più tardi</button>
                    </div>`;
            }
        }
    },

    rimandaCopia() {
        try { localStorage.setItem('copiaRimandataIl', Utils.today()); } catch (e) {}
        this.mostraStatoCopia();
    },

    datiPerCopia() {
        const el = Storage.elencoDati();
        const dati = {};
        Object.keys(el).forEach(k => { const v = el[k](); dati[k.toLowerCase()] = Array.isArray(v) ? v : []; });
        return dati;
    },

    scaricaCopiaSicurezza() {
        try {
            const dati = this.datiPerCopia();
            const adesso = new Date();
            const contenuto = {
                tipo: 'copia-sicurezza-gestionale-pastificio-gramsci',
                versione: 1,
                creataIl: adesso.toISOString(),
                dati
            };
            const blob = new Blob([JSON.stringify(contenuto, null, 2)], { type: 'application/json' });
            const pad = n => String(n).padStart(2, '0');
            const nome = `copia-sicurezza-gestionale-${adesso.getFullYear()}-${pad(adesso.getMonth() + 1)}-${pad(adesso.getDate())}-${pad(adesso.getHours())}${pad(adesso.getMinutes())}.json`;
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url; a.download = nome;
            document.body.appendChild(a); a.click(); a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 10000);
            localStorage.setItem(this._chiaveUltimoBackup, JSON.stringify({
                quando: adesso.toISOString(),
                ordini: dati.orders.filter(o => !o.deleted).length,
                clienti: dati.customers.length
            }));
            this.mostraStatoCopia();
            Utils.showToast('✅ Copia di sicurezza scaricata', 'success');
        } catch (e) {
            console.error('Errore copia di sicurezza', e);
            Utils.showToast('❌ Non sono riuscito a creare la copia: ' + e.message, 'error');
        }
    },

    loadSettings() {
        this.mostraStatoCopia();
        this.mostraInterruttori();
        console.log("⚙️ Caricamento impostazioni...");
        this.updateDropboxStatus();
    },

    updateDropboxStatus() {
        const statusDiv = document.getElementById('dropbox-status');
        const actionsDiv = document.getElementById('dropbox-actions');

        if (!statusDiv || !actionsDiv) return;

        if (Storage.dropboxClient) {
            statusDiv.innerHTML = '<p class="text-green-600 font-bold">✅ Connesso</p>';
            actionsDiv.innerHTML = `
            <button onclick="app.manualSync()" class="bg-blue-600 text-white px-4 py-2 rounded mr-2 hover:bg-blue-700">🔄 Sincronizza ora</button>
            <button onclick="app.disconnectDropbox()" class="bg-red-600 text-white px-4 py-2 rounded hover:bg-red-700">Disconnetti</button>
        `;
        } else {
            statusDiv.innerHTML = '<p class="text-gray-600">Non connesso</p>';
            actionsDiv.innerHTML = `
            <button onclick="app.connectDropbox()" class="bg-green-600 text-white px-4 py-2 rounded hover:bg-green-700">Connetti Dropbox</button>
        `;
        }
    },

    connectDropbox() {
        Storage.startDropboxAuth();
    },

    async manualSync() {
        if (!Storage.dropboxClient) {
            Utils.showToast("⚠️ Dropbox non connesso", "warning");
            return;
        }

        const choice = confirm("Vuoi:\n\nOK = Scaricare dati DA Dropbox\nAnnulla = Caricare dati SU Dropbox");

        if (choice) {
            // SCARICA da Dropbox
            Utils.showToast("📥 Caricamento da Dropbox...", "info");

            await CustomersModule.init();
            await ProductsModule.init();
            await OrdersModule.init();
            await FidelityModule.init();
            await CouponsModule.init();

            Utils.showToast("✅ Dati caricati da Dropbox!", "success");

            setTimeout(() => window.location.reload(), 1000);
        } else {
            // CARICA su Dropbox
            Utils.showToast("📤 Caricamento su Dropbox...", "info");
            await Storage.syncAllToDropbox(false);
            Utils.showToast("✅ Dati caricati su Dropbox!", "success");
        }
    },

    // ==========================================
    // MODAL MANAGEMENT
    // ==========================================

    openModal(modalId) {
        const modal = document.getElementById(modalId);
        if (modal) {
            modal.classList.remove('hidden');
            modal.classList.add('flex');
        }
    },

    closeModal(modalId) {
        if (modalId === 'new-order-modal') {
            this.editingCartIndex = null;
            const q = document.getElementById('quick-quantity-modal');
            if (q) q.remove();
        }
        const modal = document.getElementById(modalId);
        if (modal) {
            modal.classList.add('hidden');
            modal.classList.remove('flex');
        }
    },

    // ==========================================
    // ACTIONS
    // ==========================================

    // ==========================================
    // DROPBOX
    // ==========================================

    disconnectDropbox() {
        if (confirm("Disconnettere Dropbox?")) {
            Storage.disconnectDropbox();
            this.loadSettings();
        }
    },

    async syncWithDropbox() {
        if (this._syncInCorso) return;

        if (!Storage.dropboxClient) {
            Storage.statoSync('locale');
            Utils.showToast("📴 Dropbox non collegato: i dati sono solo su questo dispositivo", "error");
            return;
        }
        if (navigator.onLine === false) {
            Storage.statoSync('offline');
            Utils.showToast("❌ Senza internet: non sincronizzato", "error");
            return;
        }

        this._syncInCorso = true;
        Utils.showToast("🔄 Sincronizzazione in corso...", "info");
        Storage.statoSync('lavoro');

        try {
            // 1. Invia i dati di questo dispositivo (unendoli a quelli già su Dropbox)
            await Storage.syncAllToDropbox(false);
            if (Storage.ultimoStatoSync === 'errore' || Storage.ultimoStatoSync === 'offline') {
                Utils.showToast("❌ Sincronizzazione NON riuscita: i dati sono solo su questo dispositivo", "error");
                return;
            }

            // 2. Rileggi tutto da Dropbox (le novità degli altri dispositivi)
            Storage.ultimaRev = {};
            await Storage.aggiornaDaDropbox();
            if (Storage.ultimoAggiornamentoOk === false) {
                Storage.statoSync(navigator.onLine === false ? 'offline' : 'errore');
                Utils.showToast("❌ Sincronizzazione NON riuscita: Dropbox non risponde", "error");
                return;
            }

            // 3. Ridisegna la schermata e conferma
            this.loadTabContent(this.currentTab);
            Storage.statoSync('ok');
            Utils.showToast("✅ Sincronizzazione completata!", "success");
        } catch (error) {
            console.error("Errore sincronizzazione:", error);
            Storage.statoSync(navigator.onLine === false ? 'offline' : 'errore');
            Utils.showToast("❌ Sincronizzazione NON riuscita", "error");
        } finally {
            this._syncInCorso = false;
        }
    },

    // ==========================================
    // IMPORT/EXPORT DATI
    // ==========================================

    // Esporta tutti i dati in JSON
    exportData() {
        console.log("📤 Esportazione dati...");

        const data = {
            version: "2.0",
            exportDate: new Date().toISOString(),
            customers: CustomersModule.customers,
            products: ProductsModule.products,
            orders: OrdersModule.orders,
            fidelity: FidelityModule.lista(),
            campaigns: CouponsModule.campaigns
        };

        // Converti in JSON
        const json = JSON.stringify(data, null, 2);

        // Crea file e download
        const blob = new Blob([json], { type: 'application/json' });
        const url = URL.createObjectURL(blob);

        const a = document.createElement('a');
        a.href = url;
        a.download = `gestionale-ordini-${Utils.today()}.json`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);

        Utils.showToast("✅ Dati esportati!", "success");
        console.log("✅ Export completato");
    },

    // Importa dati da JSON
    importData() {
        console.log("📥 Apertura file picker...");

        const fileInput = document.getElementById('import-file-input');

        fileInput.onchange = async (e) => {
            const file = e.target.files[0];
            if (!file) return;

            try {
                Utils.showToast("📂 Lettura file...", "info");

                const text = await file.text();
                const data = JSON.parse(text);

                console.log("📊 File letto:", data);

                // Controlla se è formato vecchio o nuovo
                if (data.version === "2.0") {
                    // Formato nuovo
                    await this.importNewFormat(data);
                } else {
                    // Formato vecchio (usa TestData)
                    await TestData.importFromOldJSON(data);
                }

                // Reset input
                fileInput.value = '';

            } catch (error) {
                console.error("❌ Errore importazione:", error);
                Utils.showToast("❌ Errore: file non valido", "error");
            }
        };

        fileInput.click();
    },

    // Importa formato nuovo (2.0)
    async importNewFormat(data) {
        console.log("📥 Importazione formato nuovo...");

        if (confirm("⚠️ Questo sovrascriverà i dati esistenti. Continuare?")) {

            // Importa tutto
            if (data.customers) {
                CustomersModule.customers = data.customers;
                await CustomersModule.saveCustomers();
            }

            if (data.products) {
                ProductsModule.products = data.products;
                await ProductsModule.saveProducts();
            }

            if (data.orders) {
                OrdersModule.orders = data.orders;
                await OrdersModule.saveOrders();
            }

            if (data.fidelity) {
                FidelityModule.fidelityCustomers = data.fidelity;
                await FidelityModule.saveFidelity();
            }

            if (data.campaigns) {
                CouponsModule.campaigns = data.campaigns;
                await CouponsModule.saveCampaigns();
            }

            Utils.showToast("✅ Dati importati con successo!", "success");

            // Ricarica app
            this.refresh();
        }
    },

    // ==========================================
    // SETUP UI
    // ==========================================

    setupUI() {
        console.log("🎨 Setup UI...");

        // Setup auto-hide floating buttons
        this.setupFloatingButtons();

        // Setup shortcuts tastiera (per desktop)
        this.setupKeyboardShortcuts();
    },

    setupFloatingButtons() {
        let lastScrollTop = 0;
        const floatingButtons = document.getElementById('floating-buttons');

        if (!floatingButtons) return;
        floatingButtons.style.transition = 'transform 0.2s, opacity 0.2s';

        window.addEventListener('scroll', () => {
            const scrollTop = window.pageYOffset || document.documentElement.scrollTop;
            const differenza = scrollTop - lastScrollTop;
            if (Math.abs(differenza) < 8) return; // ignora i micro-movimenti del dito

            if (differenza > 0 && scrollTop > 40) {
                // Scroll giù - nascondi
                floatingButtons.style.transform = 'translateY(100px)';
                floatingButtons.style.opacity = '0';
            } else {
                // Scroll su - mostra
                floatingButtons.style.transform = 'translateY(0)';
                floatingButtons.style.opacity = '1';
            }

            lastScrollTop = scrollTop;
        }, { passive: true });
    },

    updateFloatingButtons(tabName) {
        const floatingButtons = document.getElementById('floating-buttons');
        if (!floatingButtons) return;

        // Mostra solo in alcune tab
        if (tabName !== 'dashboard') {
            // (in tutte le schede tranne la Home, dove non serve)
            floatingButtons.style.display = 'flex';
            floatingButtons.style.transform = 'translateY(0)';
            floatingButtons.style.opacity = '1';
        } else {
            floatingButtons.style.display = 'none';
        }
    },

    setupKeyboardShortcuts() {
        document.addEventListener('keydown', (e) => {
            // Ctrl/Cmd + numero = switch tab
            if ((e.ctrlKey || e.metaKey) && e.key >= '1' && e.key <= '6') {
                e.preventDefault();
                const tabs = ['dashboard', 'orders', 'customers', 'products', 'fidelity', 'settings'];
                const index = parseInt(e.key) - 1;
                if (tabs[index]) {
                    this.switchTab(tabs[index]);
                }
            }
        });
    },

    // ==========================================
    // UTILITY
    // ==========================================

    updateElement(elementId, value) {
        const element = document.getElementById(elementId);
        if (element) {
            element.textContent = value;
        }
    },

    refresh() {
        console.log("🔄 Refresh app...");
        this.loadTabContent(this.currentTab);
    }
};

// Rendi App disponibile globalmente
window.app = App;

// Auto-inizializzazione quando il DOM è pronto
document.addEventListener('DOMContentLoaded', () => {
    App.init();
});

console.log("✅ App.js caricato");
