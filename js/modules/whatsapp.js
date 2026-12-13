const WhatsAppModule = {

    // "ore 10:30" se c'è l'ora, altrimenti "mattina" / "pomeriggio" (con conPrefisso: "ore ..." oppure "in mattinata" ecc.)
    // Link per lasciare una recensione su Google (finisce in fondo a ogni messaggio)
    // Pagina nostra (recensione.html): mostra logo e titolo nell'anteprima di WhatsApp e poi apre la recensione su Google
    LINK_RECENSIONE: 'https://pastificiogramsci.github.io/recensione',

    codaRecensione() {
        return `⭐⭐⭐⭐⭐
Ti è piaciuto? Lasciaci una recensione su Google!
👉 ${this.LINK_RECENSIONE}`;
    },

    oraTesto(o, conPrefisso = false) {
        if (!o) return '';
        if (o.deliveryTime) return conPrefisso ? `ore ${o.deliveryTime}` : o.deliveryTime;
        if (o.deliveryPeriod === 'mattina') return conPrefisso ? 'in mattinata' : '(mattina)';
        if (o.deliveryPeriod === 'pomeriggio') return conPrefisso ? 'nel pomeriggio' : '(pomeriggio)';
        return '';
    },

    // ✅ NUOVA FUNZIONE: Gestisce nome/cognome vuoti
    getDisplayName(customer) {
        const firstName = (customer.firstName || '').trim();
        const lastName = (customer.lastName || '').trim();

        if (firstName && lastName) {
            return `${firstName} ${lastName}`;
        } else if (firstName) {
            return firstName;
        } else if (lastName) {
            return lastName;
        } else {
            return 'Cliente';
        }
    },

    // Messaggio di benvenuto al programma fidelity (solo testo, niente tessera da allegare)
    sendWelcomeMessage(customer) {
        const phone = this.formatPhone(customer.phone);
        if (!phone) {
            Utils.showToast("Numero telefono non valido", "error");
            return;
        }

        const displayName = this.getDisplayName(customer);

        const message = `🎉 Ciao ${displayName}!

Benvenuto/a nel programma *Fidelity* del Pastificio Gramsci! 🎊

Come funziona:
- Ogni 20€ di spesa = 1 bollino ⭐
- Ogni 10 bollini = 1 premio 🎁

Non devi portare nessuna tessera: quando passi da noi basta dirci il tuo nome e i bollini li segniamo noi. Ti avvisiamo qui su WhatsApp ogni volta che ne guadagni! 📲

Grazie per averci scelto! 😊

${this.codaRecensione()}

_Pastificio Gramsci_`;

        this.openWhatsApp(phone, message);
    },

    sendStampsNotification(customer, stampsAdded, currentStamps, stampsNeeded, availableRewards = 0, appenaSbloccati = 0) {
        const phone = this.formatPhone(customer.phone);
        if (!phone) {
            console.warn("⚠️ Numero telefono non valido per notifica bollini");
            return;
        }

        const displayName = this.getDisplayName(customer);
        const stars = '⭐'.repeat(Math.max(0, Math.min(stampsAdded, 10)));
        const totaleBollini = currentStamps + stampsNeeded;
        const fila = '🎁🎁🎁🎁🎁🎁🎁';
        let message = '';

        if (appenaSbloccati > 0) {
            // Il premio si è appena sbloccato
            const titolo = appenaSbloccati === 1 ? 'HAI GUADAGNATO UN PREMIO!' : `HAI GUADAGNATO ${appenaSbloccati} PREMI!`;
            message = `🎉🎉🎉 *COMPLIMENTI ${displayName}!* 🎉🎉🎉

Ti abbiamo aggiunto ${stampsAdded} ${stampsAdded === 1 ? 'bollino' : 'bollini'} ${stars}

${fila}
*${titolo}*
${fila}`;
            if (availableRewards > appenaSbloccati) {
                message += `

In tutto ora hai *${availableRewards} premi* da ritirare!`;
            }
            message += `

👉 ${availableRewards === 1 ? 'È tuo' : 'Sono tuoi'}: passa a ritirar${availableRewards === 1 ? 'lo' : 'li'} quando vuoi e dì il tuo nome al banco. 😊

📊 Prossimo premio: ${currentStamps}/${totaleBollini} bollini

${this.codaRecensione()}

_Pastificio Gramsci_`;
        } else if (availableRewards > 0) {
            // Aveva già un premio non ritirato
            const titolo = availableRewards === 1 ? 'HAI ANCORA UN PREMIO DA RITIRARE!' : `HAI ANCORA ${availableRewards} PREMI DA RITIRARE!`;
            message = `Ciao ${displayName}! ${stars}
Ti abbiamo aggiunto ${stampsAdded} ${stampsAdded === 1 ? 'bollino' : 'bollini'}.

${fila}
*${titolo}*
${fila}

${availableRewards === 1 ? 'Ti sta aspettando' : 'Ti stanno aspettando'}: passa in negozio quando vuoi e dì il tuo nome al banco. 😊

📊 Prossimo premio: ${currentStamps}/${totaleBollini} bollini

${this.codaRecensione()}

_Pastificio Gramsci_`;
        } else {
            message = `🎉 Ciao ${displayName}!

Ti abbiamo appena aggiunto ${stampsAdded} ${stampsAdded === 1 ? 'bollino' : 'bollini'}! ${stars}

📊 Stato bollini:
- Bollini attuali: ${currentStamps}
- Mancano ${stampsNeeded} bollini al prossimo premio

Continua così! 🎁

${this.codaRecensione()}

_Pastificio Gramsci_`;
        }

        this.openWhatsApp(phone, message);
    },

    sendOrderConfirmation(order) {
        const customer = CustomersModule.getCustomerById(order.customerId);
        if (!customer) return;

        const phone = this.formatPhone(customer.phone);
        if (!phone) return;

        const displayName = this.getDisplayName(customer);

        const itemsList = order.items.map(item => {
            const product = ProductsModule.getProductById(item.productId);
            const displayQty = Utils.formatProductQuantity(item.quantity, product, item);
            return `• ${product?.name || 'Prodotto'} - ${displayQty}`;
        }).join('\n');

        // ✅ FORMATTAZIONE CORRETTA (NO spazi extra!)
        const message = `🎉 *ORDINE CONFERMATO* 🎉

📦 *#${order.orderNumber}*

Ciao ${displayName}!

${itemsList}

📅 *Ritiro:* ${Utils.formatDate(order.deliveryDate)} ${this.oraTesto(order)}

Grazie per averci scelto! 😊

${this.codaRecensione()}

_Pastificio Gramsci_`;

        this.openWhatsApp(phone, message);
    },

    // Messaggio "ordine cancellato"
    sendOrderCancelled(order) {
        const customer = CustomersModule.getCustomerById(order.customerId);
        if (!customer) return;

        const phone = this.formatPhone(customer.phone);
        if (!phone) {
            Utils.showToast("❌ Cliente senza numero di telefono", "error");
            return;
        }

        const displayName = this.getDisplayName(customer);
        const dataRitiro = order.deliveryDate
            ? `\n📅 Era previsto per: ${Utils.formatDate(order.deliveryDate)}${this.oraTesto(order) ? ' ' + this.oraTesto(order) : ''}`
            : '';

        const message = `❌ *ORDINE CANCELLATO* ❌

📦 *#${order.orderNumber || ''}*

Ciao ${displayName}!

Ti confermiamo che il tuo ordine è stato cancellato.${dataRitiro}

Per qualsiasi informazione siamo a tua disposizione. 😊

_Pastificio Gramsci_`;

        this.openWhatsApp(phone, message);
    },

    // Messaggio "premio riscosso"
    sendRewardRedeemedMessage(customer, reward, remaining = 0) {
        const phone = this.formatPhone(customer.phone);
        if (!phone) {
            Utils.showToast("❌ Cliente senza numero di telefono", "error");
            return;
        }

        const displayName = this.getDisplayName(customer);
        const vecchio = (reward && /pasta fresca omaggio/i.test(reward.description || ''));
        const descrizione = (reward && (reward.redeemedItem || (!vecchio && reward.description))) || 'Premio fidelity';

        let message = `🎁 *PREMIO RISCOSSO* 🎁

Ciao ${displayName}!

Hai ritirato il tuo premio:
✅ ${descrizione}`;

        if (remaining > 0) {
            message += `

Hai ancora ${remaining} ${remaining === 1 ? 'premio' : 'premi'} da ritirare! 🎉`;
        } else {
            message += `

Continua a raccogliere bollini per il prossimo! ⭐`;
        }

        message += `

Grazie per essere un nostro cliente! 😊

${this.codaRecensione()}

_Pastificio Gramsci_`;

        this.openWhatsApp(phone, message);
    },

    // Invia notifica modifica ordine
    sendOrderModification(order, oldOrder = null) {
        const customer = CustomersModule.getCustomerById(order.customerId);
        if (!customer?.phone) {
            Utils.showToast("❌ Cliente senza numero di telefono", "error");
            return;
        }

        const customerName = this.getDisplayName(customer);
        const formattedDate = Utils.formatDate(order.deliveryDate);
        const formattedTime = this.oraTesto(order, true);

        let message = `🔔 MODIFICA ORDINE #${order.orderNumber}\n\n`;
        message += `Ciao ${customerName},\nabbiamo modificato il tuo ordine:\n\n`;

        // Se la data è cambiata
        if (oldOrder && oldOrder.deliveryDate !== order.deliveryDate) {
            const oldFormattedDate = Utils.formatDate(oldOrder.deliveryDate);
            message += `📅 Nuova data consegna: ${formattedDate}`;
            if (formattedTime) message += ` ${formattedTime}`;
            message += `\n(prima era: ${oldFormattedDate}`;
            if (this.oraTesto(oldOrder, true)) message += ` ${this.oraTesto(oldOrder, true)}`;
            message += `)\n\n`;
        } else {
            message += `📅 Data consegna: ${formattedDate}`;
            if (formattedTime) message += ` ${formattedTime}`;
            message += `\n\n`;
        }

        // Prodotti
        message += `📦 Prodotti:\n`;
        order.items.forEach(item => {
            const product = ProductsModule.getProductById(item.productId);
            const productName = product?.name || 'Prodotto';
            const displayQty = Utils.formatProductQuantity(item.quantity, product, item);
            message += `• ${productName} - ${displayQty}\n`;
        });

        // Note
        if (order.notes) {
            message += `\n\n📝 Note: ${order.notes}`;
        }

        message += `\n\n✅ Ti confermiamo la modifica!`;
        message += `\n\n${this.codaRecensione()}\n\n_Pastificio Gramsci_`;

        this.openWhatsApp(customer.phone, message);
    },

    sendCouponMessage(customer, coupon) {
        if (!SettingsModule.couponsAttivi()) {
            Utils.showToast("⏸️ Invio coupon online sospeso (Impostazioni → Fidelity e Coupon)", "info");
            return;
        }
        const phone = this.formatPhone(customer.phone);
        if (!phone) return;

        const displayName = this.getDisplayName(customer);

        // ⬇️ LEGGI SEMPRE DALLA CAMPAGNA (RETROATTIVO) ⬇️
        const campaign = CouponsModule.getCampaignById(coupon.campaignId);
        const description = campaign ? campaign.description : coupon.description;
        // ⬆️ FINE MODIFICA RETROATTIVA ⬆️

        const message = `🎁 REGALO SPECIALE! 🎁

Ciao ${displayName}!

Hai ricevuto un *COUPON SCONTO* per ringraziarti della tua fedeltà! 🎉

🎫 *COSA INCLUDE:*
➡️ ${description}

📱 *COME USARLO:*
Mostra questo QR code alla cassa al tuo prossimo acquisto!

*Codice:* ${coupon.code}
*Valido fino al:* ${Utils.formatDate(coupon.expiryDate)}

Non perderlo! ⏰

Grazie di cuore! ❤️

${this.codaRecensione()}

_Pastificio Gramsci_`;

        QRModule.generateCouponQR(customer.id, coupon.id, (blob) => {
            if (blob) {
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                const fileName = this.getDisplayName(customer).replace(/\s+/g, '-');
                a.href = url;
                a.download = `coupon-${fileName}.png`;
                a.click();
                URL.revokeObjectURL(url);

                setTimeout(() => {
                    this.openWhatsApp(phone, message);
                }, 1000);

                Utils.showToast("📱 Card coupon scaricata! Mandala su WhatsApp", "success");
            } else {
                this.openWhatsApp(phone, message);
            }
        });
    },
    
    sendDeliveryNotification(order, bollini = null) {
        const customer = CustomersModule.getCustomerById(order.customerId);
        if (!customer) return;

        const phone = this.formatPhone(customer.phone);
        if (!phone) return;

        const displayName = this.getDisplayName(customer);

        let blocco = '';
        if (bollini) {
            const premi = bollini.premiDisponibili || 0;
            const nuovi = bollini.appenaSbloccati || 0;
            const totale = bollini.attuali + bollini.mancano;
            const fila = '🎁🎁🎁🎁🎁🎁🎁';
            blocco = `
⭐ Con questo ordine hai guadagnato ${bollini.aggiunti} ${bollini.aggiunti === 1 ? 'bollino' : 'bollini'}!
`;
            if (premi > 0) {
                const titolo = nuovi > 0
                    ? (nuovi === 1 ? 'HAI GUADAGNATO UN PREMIO!' : `HAI GUADAGNATO ${nuovi} PREMI!`)
                    : (premi === 1 ? 'HAI ANCORA UN PREMIO DA RITIRARE!' : `HAI ANCORA ${premi} PREMI DA RITIRARE!`);
                blocco += `
${fila}
*${titolo}*
${fila}
`;
                if (premi > nuovi && nuovi > 0) blocco += `
In tutto ora hai *${premi} premi* da ritirare!
`;
                blocco += `
👉 ${premi === 1 ? 'È tuo' : 'Sono tuoi'}: passa a ritirar${premi === 1 ? 'lo' : 'li'} quando vuoi e dì il tuo nome al banco. 😊

📊 Prossimo premio: ${bollini.attuali}/${totale} bollini
`;
            } else {
                blocco += `📊 Bollini attuali: ${bollini.attuali} su ${totale} (ne mancano ${bollini.mancano} al prossimo premio)
`;
            }
        }

        const message = `📦 Ciao ${displayName}!

Il tuo ordine *#${order.orderNumber}* è stato consegnato! 🎉
${blocco}
Grazie per averci scelto! 😊

${this.codaRecensione()}

Ci aiuti tantissimo! 🙏

_Pastificio Gramsci_`;

        this.openWhatsApp(phone, message);
    },

    formatPhone(phone) {
        if (!phone) return null;

        let cleaned = phone.replace(/[\s\-\(\)]/g, '');

        if (cleaned.startsWith('0')) {
            cleaned = '39' + cleaned.substring(1);
        }

        if (!cleaned.startsWith('+')) {
            cleaned = '+' + cleaned;
        }

        return cleaned;
    },

    // ✅ AGGIUNTO: Copia numero negli appunti
    copyToClipboard(text) {
        if (navigator.clipboard) {
            navigator.clipboard.writeText(text).then(() => {
                console.log('📋 Numero copiato negli appunti:', text);
            }).catch(err => {
                console.error('Errore copia clipboard:', err);
            });
        } else {
            const textArea = document.createElement('textarea');
            textArea.value = text;
            textArea.style.position = 'fixed';
            textArea.style.opacity = '0';
            document.body.appendChild(textArea);
            textArea.select();
            try {
                document.execCommand('copy');
                console.log('📋 Numero copiato (fallback):', text);
            } catch (err) {
                console.error('Errore copia fallback:', err);
            }
            document.body.removeChild(textArea);
        }
    },

    // Mostra un unico riquadro con il pulsante "Invia su WhatsApp".
    // Il tocco sul pulsante apre WhatsApp subito (il telefono lo consente solo dopo un tocco).
    codaInvii: [],

    // Passa al riquadro successivo (se ce ne sono altri in attesa)
    prossimoInvio() {
        if (this.codaInvii.length === 0) return;

        // Dopo il tocco WhatsApp si apre e questa pagina passa in secondo piano:
        // il riquadro successivo compare quando si torna sul gestionale
        setTimeout(() => {
            const mostra = () => {
                const prossimo = this.codaInvii.shift();
                if (prossimo) {
                    setTimeout(() => this.chiediInvio(prossimo.titolo, prossimo.azione), 400);
                }
            };

            if (document.visibilityState === 'hidden') {
                const alRitorno = () => {
                    if (document.visibilityState === 'visible') {
                        document.removeEventListener('visibilitychange', alRitorno);
                        mostra();
                    }
                };
                document.addEventListener('visibilitychange', alRitorno);
            } else {
                mostra();
            }
        }, 1200);
    },

    chiediInvio(titolo, azione) {
        try {
            // Se c'è già un riquadro aperto, questo aspetta il suo turno
            if (document.getElementById('wa-invio-overlay')) {
                this.codaInvii.push({ titolo, azione });
                return;
            }

            const overlay = document.createElement('div');
            overlay.id = 'wa-invio-overlay';
            overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.5);z-index:100000;display:flex;align-items:center;justify-content:center;padding:16px;';

            const box = document.createElement('div');
            box.style.cssText = 'background:#fff;border-radius:16px;max-width:360px;width:100%;padding:24px;text-align:center;box-shadow:0 10px 30px rgba(0,0,0,0.3);';

            const testo = document.createElement('p');
            testo.style.cssText = 'font-size:18px;font-weight:600;margin:0 0 20px 0;color:#1f2937;white-space:pre-line;';
            testo.textContent = titolo;

            const si = document.createElement('button');
            si.id = 'wa-invio-si';
            si.type = 'button';
            si.textContent = '📲 Invia su WhatsApp';
            si.style.cssText = 'display:block;width:100%;background:#16a34a;color:#fff;border:0;border-radius:12px;padding:14px;font-size:17px;font-weight:700;margin-bottom:10px;';

            const no = document.createElement('button');
            no.id = 'wa-invio-no';
            no.type = 'button';
            no.textContent = 'Non ora';
            no.style.cssText = 'display:block;width:100%;background:#e5e7eb;color:#374151;border:0;border-radius:12px;padding:12px;font-size:15px;';

            si.onclick = () => {
                overlay.remove();
                try { azione(); } catch (e) { console.error('❌ Errore invio WhatsApp:', e); }
                this.prossimoInvio();
            };
            no.onclick = () => {
                overlay.remove();
                this.prossimoInvio();
            };

            box.appendChild(testo);
            box.appendChild(si);
            box.appendChild(no);
            overlay.appendChild(box);
            document.body.appendChild(overlay);

            // Aprire WhatsApp mette il gestionale in secondo piano (su alcuni telefoni lo chiude):
            // il pulsante si attiva solo quando i dati sono già al sicuro su Dropbox (massimo 8 secondi di attesa)
            if (typeof Storage !== 'undefined' && Storage.salvataggiInCorso > 0) {
                const testoOriginale = si.textContent;
                si.disabled = true;
                si.style.opacity = '0.6';
                si.textContent = '⏳ Salvataggio in corso...';
                const inizio = Date.now();
                const controlla = () => {
                    if (!document.body.contains(overlay)) return;
                    if (Storage.salvataggiInCorso > 0 && Date.now() - inizio < 8000) {
                        setTimeout(controlla, 200);
                        return;
                    }
                    si.disabled = false;
                    si.style.opacity = '1';
                    si.textContent = testoOriginale;
                };
                setTimeout(controlla, 200);
            }
        } catch (e) {
            console.error('❌ Errore riquadro WhatsApp:', e);
        }
    },

    // Apre l'indirizzo (separato per poterlo provare)
    navigaA(url) {
        window.location.href = url;
    },

    openWhatsApp(phone, message) {
        const phoneFormatted = this.formatPhone(phone);

        if (!phoneFormatted) {
            Utils.showToast("❌ Numero telefono non valido", "error");
            return;
        }

        // Rimuovi + per WhatsApp
        const phoneClean = phoneFormatted.replace(/\+/g, '');

        // ✅ IMPORTANTE: Valida che il numero sia solo cifre
        if (!/^\d+$/.test(phoneClean)) {
            console.error('❌ Numero contiene caratteri non validi:', phoneClean);
            Utils.showToast(`❌ Numero non valido: ${phoneClean}`, "error");
            return;
        }

        const isMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
        const isAndroid = /Android/i.test(navigator.userAgent);

        // ✅ Copia numero negli appunti come backup
        this.copyToClipboard(phoneClean);

        let url;

        if (isAndroid) {
            // ✅ Android: apre SOLO WhatsApp Business (numero aziendale).
            // Niente ripiego sul WhatsApp normale: così il numero personale non viene mai usato.
            const encodedMessage = encodeURIComponent(message);
            const safeMessage = encodedMessage
                .replace(/'/g, '%27')
                .replace(/\(/g, '%28')
                .replace(/\)/g, '%29')
                .replace(/\*/g, '%2A')
                .replace(/_/g, '%5F');
            url = `intent://send?phone=${phoneClean}&text=${safeMessage}` +
                `#Intent;scheme=whatsapp;package=com.whatsapp.w4b;end`;

            console.log('📱 Android - WhatsApp Business');
            console.log('📞 Numero:', phoneClean);

        } else if (isMobile) {
            // ✅ Altri telefoni (iPhone...): app WhatsApp
            const safeMessage = encodeURIComponent(message)
                .replace(/'/g, '%27')  // Apostrofi
                .replace(/\(/g, '%28')  // Parentesi
                .replace(/\)/g, '%29')
                .replace(/\*/g, '%2A')  // Asterischi (bold WhatsApp)
                .replace(/_/g, '%5F');   // Underscore (italic WhatsApp)

            url = `whatsapp://send?phone=${phoneClean}&text=${safeMessage}`;

            console.log('📱 Mobile - App WhatsApp');
            console.log('📞 Numero:', phoneClean);

        } else {
            // ✅ Desktop: wa.me funziona meglio
            const encodedMessage = encodeURIComponent(message);
            url = `https://wa.me/${phoneClean}?text=${encodedMessage}`;

            console.log('💻 Desktop - WhatsApp Web');
            console.log('📞 Numero:', phoneClean);
        }

        try {
            if (isMobile) {
                // Apre WhatsApp direttamente, senza altre conferme
                this.navigaA(url);
            } else {
                const newWindow = window.open(url, '_blank');

                if (!newWindow || newWindow.closed || typeof newWindow.closed === 'undefined') {
                    Utils.showToast(`❌ Popup bloccato. Numero copiato: ${phoneClean}`, "error", 5000);
                    return;
                }
            }

        } catch (error) {
            console.error('❌ Errore apertura WhatsApp:', error);
            Utils.showToast(`❌ Errore. Numero copiato negli appunti: ${phoneClean}`, "error");
        }
    },

};

window.WhatsAppModule = WhatsAppModule;
