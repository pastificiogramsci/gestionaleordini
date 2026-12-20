// ============================================
// 🎁 SISTEMA FIDELITY
// ============================================

const FidelityModule = {

    fidelityCustomers: [],

    // ==========================================
    // INIZIALIZZAZIONE
    // ==========================================

    async init() {
        await this.loadFidelity();
        console.log("✅ Modulo Fidelity inizializzato");
    },

    // ==========================================
    // CARICAMENTO DATI
    // ==========================================

    async loadFidelity() {
        this.fidelityCustomers = await Storage.loadFidelity();
        console.log(`📋 Caricati ${this.fidelityCustomers.length} clienti fidelity`);
    },

    async saveFidelity() {
        try { if (window.app && window.app.aggiornaPremiHome) window.app.aggiornaPremiHome(); } catch (e) { /* la Home si aggiorna alla prossima apertura */ }
        await Storage.saveFidelity(this.fidelityCustomers);
        console.log("💾 Fidelity salvato");
    },

    // ==========================================
    // GESTIONE CLIENTE FIDELITY
    // ==========================================

    // Registra nuovo cliente nel programma fidelity
    registerCustomer(customerId) {
        // Controlla se già registrato
        const existing = this.getFidelityCustomer(customerId);
        if (existing) {
            Utils.showToast("Cliente già nel programma fidelity", "warning");
            return existing;
        }

        const fidelityData = {
            customerId: customerId,
            stamps: 0,
            totalStamps: 0,
            rewards: [],
            history: [],
            joinedAt: new Date().toISOString()
        };

        fidelityData.updatedAt = fidelityData.joinedAt;

        // Se il cliente era stato eliminato dal programma, riparte da zero sullo stesso record
        const eliminato = this.fidelityCustomers.find(x => x.customerId === customerId && x.deleted);
        if (eliminato) {
            Object.keys(eliminato).forEach(k => delete eliminato[k]);
            Object.assign(eliminato, fidelityData);
            this.saveFidelity();
            Utils.showToast("✅ Cliente registrato nel programma fidelity!", "success");
            return eliminato;
        }

        this.fidelityCustomers.push(fidelityData);
        this.saveFidelity();

        Utils.showToast("✅ Cliente registrato nel programma fidelity!", "success");
        return fidelityData;
    },

    // Alias per compatibilità
    addCustomerToFidelity(customerId) {
        return this.registerCustomer(customerId);
    },

    // Ottieni dati fidelity di un cliente
    getFidelityCustomer(customerId) {
        return this.fidelityCustomers.find(f => f.customerId === customerId && !f.deleted);
    },

    // Clienti fidelity "vivi" (quelli eliminati restano nel file come traccia, per cancellarli anche sugli altri dispositivi)
    lista() {
        return this.fidelityCustomers.filter(f => !f.deleted);
    },

    // Elimina un cliente dal programma fidelity (si propaga agli altri dispositivi)
    removeCustomer(customerId) {
        const f = this.fidelityCustomers.find(x => x.customerId === customerId && !x.deleted);
        if (!f) return false;
        const adesso = new Date().toISOString();
        f.deleted = true;
        f.deletedAt = adesso;
        f.updatedAt = adesso;
        this.saveFidelity();
        return true;
    },

    // Azzera tutto il programma fidelity (si propaga agli altri dispositivi)
    removeAll() {
        const adesso = new Date().toISOString();
        this.fidelityCustomers.forEach(f => {
            if (!f.deleted) { f.deleted = true; f.deletedAt = adesso; f.updatedAt = adesso; }
        });
        return this.saveFidelity();
    },

    // ==========================================
    // GESTIONE BOLLINI
    // ==========================================

    // Aggiungi bollini a un cliente
    addStamps(customerId, stampsToAdd, orderId = null, sendWhatsApp = true) {
        let fidelity = this.getFidelityCustomer(customerId);

        if (!fidelity) {
            fidelity = this.registerCustomer(customerId);
        }

        const stampsBefore = fidelity.stamps;
        fidelity.stamps += stampsToAdd;
        fidelity.totalStamps += stampsToAdd;

        // Ogni 10 bollini = 1 premio
        let rewardsEarned = 0;
        while (fidelity.stamps >= CONFIG.FIDELITY.STAMPS_FOR_REWARD) {
            fidelity.stamps -= CONFIG.FIDELITY.STAMPS_FOR_REWARD;
            this.addReward(customerId, CONFIG.FIDELITY.DEFAULT_REWARD);
            rewardsEarned++;
        }

        fidelity.updatedAt = new Date().toISOString();

        // Cronologia
        const voce = {
            id: Utils.generateId(),
            type: 'earned',
            stamps: stampsToAdd,
            orderId: orderId,
            date: new Date().toISOString()
        };
        fidelity.history.push(voce);

        this.saveFidelity();

        // Aggiunta fatta a mano (non da un ordine): per qualche secondo si può annullare con un tocco
        if (!orderId && window.app && typeof window.app.mostraAnnullaBollini === 'function') {
            window.app.mostraAnnullaBollini(customerId, voce.id, stampsToAdd);
        }

        // Calcola premi disponibili
        const availableRewards = this.getAvailableRewards(customerId).length;
        const stampsNeeded = CONFIG.FIDELITY.STAMPS_FOR_REWARD - fidelity.stamps;

        // Toast feedback
        if (rewardsEarned > 0) {
            Utils.showToast(`🎉 ${rewardsEarned} premio/i sbloccato/i!`, "success");
        } else {
            Utils.showToast(`✅ +${stampsToAdd} bollini!`, "success");
        }

        // Propone l'avviso WhatsApp (un solo riquadro, con il pulsante da toccare)
        if (sendWhatsApp && window.WhatsAppModule) {
            const customer = window.CustomersModule?.getCustomerById(customerId);
            if (customer && customer.phone) {
                const bolliniOra = fidelity.stamps;
                window.WhatsAppModule.chiediInvio(
                    `⭐ Bollini aggiunti: +${stampsToAdd}\n\nAvvisare il cliente su WhatsApp?`,
                    () => window.WhatsAppModule.sendStampsNotification(
                        customer,
                        stampsToAdd,
                        bolliniOra,
                        stampsNeeded,
                        availableRewards,
                        rewardsEarned
                    )
                );
            }
        }

        return fidelity;
    },

    // Prima di annullare un'aggiunta: dice se si può fare e cosa succederebbe.
    // Ritorna { ok, motivo, togliePremio }
    verificaAnnullaAggiunta(customerId, historyId) {
        const f = this.getFidelityCustomer(customerId);
        if (!f) return { ok: false, motivo: 'Cliente non nel programma fidelity' };
        const voce = (f.history || []).find(h => h.id === historyId);
        if (!voce || voce.type !== 'earned') return { ok: false, motivo: 'Aggiunta non trovata' };
        if (voce.annullato) return { ok: false, motivo: 'Questa aggiunta è già stata annullata' };
        if (voce.orderId) return { ok: false, motivo: 'Questi bollini sono legati a un ordine consegnato: si tolgono riaprendo l\'ordine' };

        const per = CONFIG.FIDELITY.STAMPS_FOR_REWARD;
        let stamps = f.stamps - voce.stamps;
        let premiDaTogliere = 0;
        while (stamps < 0) { stamps += per; premiDaTogliere++; }
        const nonRiscattati = (f.rewards || []).filter(r => !r.redeemed).length;
        if (premiDaTogliere > nonRiscattati) {
            return { ok: false, motivo: 'Questa aggiunta aveva dato un premio che è già stato usato: non posso annullarla da solo' };
        }
        return { ok: true, togliePremio: premiDaTogliere, stampsDopo: stamps };
    },

    // Annulla un'aggiunta fatta per errore: toglie i bollini e, se erano scattati, anche i premi non ancora usati
    annullaAggiunta(customerId, historyId) {
        const v = this.verificaAnnullaAggiunta(customerId, historyId);
        if (!v.ok) return v;
        const f = this.getFidelityCustomer(customerId);
        const voce = f.history.find(h => h.id === historyId);
        const adesso = new Date().toISOString();

        f.stamps = v.stampsDopo;
        f.totalStamps = Math.max(0, (f.totalStamps || 0) - voce.stamps);

        // I premi appena sbloccati sono i più recenti tra quelli non ancora usati
        for (let i = 0; i < v.togliePremio; i++) {
            let idx = -1;
            for (let k = f.rewards.length - 1; k >= 0; k--) { if (!f.rewards[k].redeemed) { idx = k; break; } }
            if (idx >= 0) {
                const premio = f.rewards[idx];
                f.rewards.splice(idx, 1);
                const vocePremio = f.history.find(h => h.type === 'reward_earned' && h.rewardId === premio.id);
                if (vocePremio) vocePremio.annullato = true;
            }
        }

        voce.annullato = true;
        f.history.push({
            id: Utils.generateId(),
            type: 'aggiunta_annullata',
            stamps: voce.stamps,
            reason: 'Aggiunta annullata',
            premiTolti: v.togliePremio,
            date: adesso
        });
        f.updatedAt = adesso;
        this.saveFidelity();
        return { ok: true, togliePremio: v.togliePremio };
    },

    // Rimuovi bollini (per correzioni errori)
    removeStamps(customerId, stampsToRemove, reason = '') {
        const fidelity = this.getFidelityCustomer(customerId);

        if (!fidelity) {
            Utils.showToast("Cliente non nel programma fidelity", "error");
            return null;
        }

        const stampsBefore = fidelity.stamps;
        fidelity.stamps = Math.max(0, fidelity.stamps - stampsToRemove);
        fidelity.updatedAt = new Date().toISOString();
        const actualRemoved = stampsBefore - fidelity.stamps;

        // Cronologia con motivo
        fidelity.history.push({
            id: Utils.generateId(),
            type: 'stamps_removed',
            stamps: actualRemoved,
            reason: reason || 'Correzione manuale',
            date: new Date().toISOString()
        });

        this.saveFidelity();
        Utils.showToast(`⚠️ Rimossi ${actualRemoved} bollini`, "warning");

        return fidelity;
    },

    // ==========================================
    // GESTIONE PREMI
    // ==========================================

    // Aggiungi premio
    addReward(customerId, rewardDescription) {
        const fidelity = this.getFidelityCustomer(customerId);

        if (!fidelity) {
            Utils.showToast("Cliente non nel programma fidelity", "error");
            return null;
        }

        const reward = {
            id: Utils.generateId(),
            description: rewardDescription,
            earnedAt: new Date().toISOString(),
            redeemed: false,
            redeemedAt: null
        };

        fidelity.rewards.push(reward);
        fidelity.updatedAt = new Date().toISOString();

        fidelity.history.push({
            id: Utils.generateId(),
            type: 'reward_earned',
            rewardId: reward.id,
            description: rewardDescription,
            date: new Date().toISOString()
        });

        this.saveFidelity();
        return reward;
    },

    // Riscatta premio
    redeemReward(customerId, rewardId, articolo = '') {
        const fidelity = this.getFidelityCustomer(customerId);

        if (!fidelity) {
            Utils.showToast("Cliente non nel programma fidelity", "error");
            return false;
        }

        const reward = fidelity.rewards.find(r => r.id === rewardId);

        if (!reward) {
            Utils.showToast("Premio non trovato", "error");
            return false;
        }

        if (reward.redeemed) {
            Utils.showToast("Premio già riscattato", "warning");
            return false;
        }

        reward.redeemed = true;
        reward.redeemedAt = new Date().toISOString();
        if (articolo) reward.redeemedItem = String(articolo).trim().slice(0, 80);
        fidelity.updatedAt = reward.redeemedAt;

        fidelity.history.push({
            id: Utils.generateId(),
            type: 'reward_redeemed',
            rewardId: rewardId,
            description: reward.redeemedItem || reward.description,
            date: new Date().toISOString()
        });

        this.saveFidelity();
        return true;
    },

    // Ottieni premi disponibili di un cliente
    getAvailableRewards(customerId) {
        const fidelity = this.getFidelityCustomer(customerId);
        if (!fidelity) return [];

        return fidelity.rewards.filter(r => !r.redeemed);
    },

    // Ottieni premi riscattati di un cliente
    getRedeemedRewards(customerId) {
        const fidelity = this.getFidelityCustomer(customerId);
        if (!fidelity) return [];

        return fidelity.rewards.filter(r => r.redeemed);
    },

    // ==========================================
    // STATISTICHE
    // ==========================================

    // Ottieni tutti i clienti con premi disponibili
    getCustomersWithAvailableRewards() {
        return this.lista().filter(f =>
            this.getAvailableRewards(f.customerId).length > 0
        );
    },

    // Ottieni top clienti per bollini
    getTopCustomersByStamps(limit = 10) {
        return [...this.lista()]
            .sort((a, b) => b.totalStamps - a.totalStamps)
            .slice(0, limit);
    },

    // Ottieni statistiche generali fidelity
    getFidelityStats() {
        const totalCustomers = this.lista().length;
        const totalStamps = this.lista().reduce((sum, f) => sum + f.totalStamps, 0);

        const allRewards = this.lista().flatMap(f => f.rewards);
        const availableRewards = allRewards.filter(r => !r.redeemed).length;
        const redeemedRewards = allRewards.filter(r => r.redeemed).length;

        return {
            totalCustomers,
            totalStamps,
            availableRewards,
            redeemedRewards,
            customersWithRewards: this.getCustomersWithAvailableRewards().length
        };
    },

    // ==========================================
    // QR CODE
    // ==========================================

    // Genera dati QR per carta fidelity
    generateFidelityQR(customerId) {
        const fidelity = this.getFidelityCustomer(customerId);

        if (!fidelity) {
            return null;
        }

        return {
            type: 'fidelity',
            customerId: customerId,
            stamps: fidelity.stamps,
            totalStamps: fidelity.totalStamps
        };
    },

    // Processa scan QR fidelity
    processFidelityQRScan(qrData) {
        if (qrData.type !== 'fidelity') {
            Utils.showToast("QR code non valido", "error");
            return null;
        }

        const fidelity = this.getFidelityCustomer(qrData.customerId);

        if (!fidelity) {
            Utils.showToast("Cliente non trovato", "error");
            return null;
        }

        return {
            fidelity: fidelity,
            customer: CustomersModule ?
                CustomersModule.getCustomerById(qrData.customerId) : null
        };
    },

    // ==========================================
    // UTILITY
    // ==========================================

    // Conta clienti fidelity totali
    getFidelityCustomersCount() {
        return this.lista().length;
    },

    // Verifica se un cliente è nel programma
    isCustomerInFidelity(customerId) {
        return this.getFidelityCustomer(customerId) !== undefined;
    },

    // Calcola progressione verso prossimo premio
    getProgressToNextReward(customerId) {
        const fidelity = this.getFidelityCustomer(customerId);
        if (!fidelity) return { current: 0, needed: CONFIG.FIDELITY.STAMPS_FOR_REWARD, percentage: 0 };

        return {
            current: fidelity.stamps,
            needed: CONFIG.FIDELITY.STAMPS_FOR_REWARD,
            percentage: (fidelity.stamps / CONFIG.FIDELITY.STAMPS_FOR_REWARD) * 100
        };
    },

    getAllFidelityCustomers() {
        return this.lista();
    },

};

// Rendi il modulo disponibile globalmente
window.FidelityModule = FidelityModule;

console.log("✅ Modulo Fidelity caricato");
