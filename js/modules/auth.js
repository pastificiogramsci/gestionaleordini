const AuthManager = {
    password: null,
    isAuthenticated: false,
    sessionKey: 'appAuthSession',

    init() {
        // Controlla se c'è sessione salvata
        const session = this.getSession();
        if (session && !this.sessionExpired(session)) {
            // Recupera password dalla sessione
            const decrypted = CryptoJS.AES.decrypt(session.encryptedPassword, session.token);
            this.password = decrypted.toString(CryptoJS.enc.Utf8);
            this.isAuthenticated = true;
            return true;
        }
        return false;
    },

    // La password non è più scritta nel codice: qui c'è solo la sua "impronta" (non si può leggere al contrario).
    // Per cambiare password in futuro basta rigenerare questi due valori.
    PASSWORD_SALT: 'd092012aad0f9bfd927b79a91e4953d0',
    PASSWORD_HASH: 'e37aa02dab90e49c8873f3e7c0fd904625db01fd74de7a37d5ddc7d60463db57',
    PASSWORD_ITERAZIONI: 50000,

    impronta(password) {
        return CryptoJS.PBKDF2(password, this.PASSWORD_SALT, {
            keySize: 8,
            iterations: this.PASSWORD_ITERAZIONI,
            hasher: CryptoJS.algo.SHA256
        }).toString();
    },

    // Dopo troppi tentativi sbagliati si aspetta un minuto
    tentativiSbagliati() {
        try { return JSON.parse(localStorage.getItem('loginTentativi') || '{"n":0,"fino":0}'); }
        catch (e) { return { n: 0, fino: 0 }; }
    },

    secondiDiAttesa() {
        const t = this.tentativiSbagliati();
        return t.fino > Date.now() ? Math.ceil((t.fino - Date.now()) / 1000) : 0;
    },

    login(password, remember = false) {
        if (this.secondiDiAttesa() > 0) return false;

        if (this.impronta(password) === this.PASSWORD_HASH) {
            localStorage.removeItem('loginTentativi');
            this.password = password;
            this.isAuthenticated = true;
            this.saveSession(remember);
            return true;
        }

        const t = this.tentativiSbagliati();
        t.n = (t.n || 0) + 1;
        if (t.n >= 5) { t.fino = Date.now() + 60 * 1000; t.n = 0; }
        localStorage.setItem('loginTentativi', JSON.stringify(t));
        return false;
    },

    logout() {
        this.password = null;
        this.isAuthenticated = false;
        this.clearSession();
        location.reload();
    },

    saveSession(remember) {
        const expiry = remember
            ? Date.now() + (30 * 24 * 60 * 60 * 1000) // 30 giorni
            : Date.now() + (30 * 60 * 1000); // 30 minuti

        const token = this.generateSecureToken();
        const encryptedPassword = CryptoJS.AES.encrypt(this.password, token).toString();

        const session = {
            token: token,
            encryptedPassword: encryptedPassword,
            expiry: expiry
        };

        const storage = remember ? localStorage : sessionStorage;
        storage.setItem(this.sessionKey, JSON.stringify(session));
    },

    generateSecureToken() {
        const array = new Uint8Array(32);
        crypto.getRandomValues(array);
        return Array.from(array, byte => byte.toString(16).padStart(2, '0')).join('');
    },

    getSession() {
        let sessionData = localStorage.getItem(this.sessionKey);
        if (sessionData) return JSON.parse(sessionData);

        sessionData = sessionStorage.getItem(this.sessionKey);
        if (sessionData) return JSON.parse(sessionData);

        return null;
    },

    clearSession() {
        localStorage.removeItem(this.sessionKey);
        sessionStorage.removeItem(this.sessionKey);
    },

    sessionExpired(session) {
        return Date.now() > session.expiry;
    },

    // CRITTOGRAFIA
    encrypt(data) {
        if (!this.password) return null;
        const encrypted = CryptoJS.AES.encrypt(JSON.stringify(data), this.password).toString();
        return encrypted;
    },

    decrypt(encryptedData) {
        if (!this.password || !encryptedData) return null;
        try {
            const decrypted = CryptoJS.AES.decrypt(encryptedData, this.password);
            const decryptedStr = decrypted.toString(CryptoJS.enc.Utf8);
            return JSON.parse(decryptedStr);
        } catch (e) {
            console.error('Errore decrittazione:', e);
            return null;
        }
    }
};

window.AuthManager = AuthManager;
