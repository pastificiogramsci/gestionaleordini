// ============================================
// ⚙️ IMPOSTAZIONI CONDIVISE (fidelity e coupon)
// Salvate su Dropbox, così valgono su tutti i dispositivi
// ============================================

const SettingsModule = {

    // Un solo record: { id, stampsEnabled, couponsEnabled, updatedAt }
    items: [],

    ID: 'impostazioni',

    recordCorrente() {
        return this.items.find(i => i.id === this.ID) || null;
    },

    // Se non è mai stato impostato nulla, è tutto attivo (come prima)
    stampsAttivi() {
        const r = this.recordCorrente();
        return !r || r.stampsEnabled !== false;
    },

    couponsAttivi() {
        const r = this.recordCorrente();
        return !r || r.couponsEnabled !== false;
    },

    async init() {
        try {
            const locale = Storage.loadLocal(CONFIG.STORAGE_KEYS.SETTINGS, []);
            this.items = Array.isArray(locale) ? locale : [];

            if (Storage.dropboxClient) {
                const remoto = await Storage.loadDropbox(CONFIG.DROPBOX_PATHS.SETTINGS);
                if (remoto && Array.isArray(remoto.data) && remoto.data.length) {
                    this.items = Storage.mergeData(CONFIG.DROPBOX_PATHS.SETTINGS, this.items, remoto.data)
                        .map(({ _source, ...resto }) => resto);
                    Storage.ultimaRev[CONFIG.DROPBOX_PATHS.SETTINGS] = remoto.rev;
                    Storage.saveLocal(CONFIG.STORAGE_KEYS.SETTINGS, this.items);
                }
            }
        } catch (e) {
            // Se il file non esiste ancora o c'è un errore di rete: restano i valori di prima
            console.log('ℹ️ Impostazioni: nessun file condiviso ancora', e && e.message);
        }
        console.log(`✅ Impostazioni: bollini ${this.stampsAttivi() ? 'attivi' : 'SOSPESI'}, coupon online ${this.couponsAttivi() ? 'attivi' : 'SOSPESI'}`);
    },

    async imposta(campo, valore) {
        let r = this.recordCorrente();
        if (!r) {
            r = { id: this.ID, stampsEnabled: true, couponsEnabled: true };
            this.items.push(r);
        }
        r[campo] = valore;
        r.updatedAt = new Date().toISOString();

        Storage.saveLocal(CONFIG.STORAGE_KEYS.SETTINGS, this.items);
        try {
            await Storage.saveDropbox(CONFIG.DROPBOX_PATHS.SETTINGS, this.items);
        } catch (e) {
            console.error('❌ Impostazioni non salvate su Dropbox:', e);
            Utils.showToast('⚠️ Impostazione salvata solo su questo dispositivo', 'error');
        }
    }
};

// Rendi il modulo disponibile globalmente
window.SettingsModule = SettingsModule;
