// ============================================
// 📦 GESTIONE ORDINI
// ============================================

const OrdersModule = {

    orders: [],

    // Stati possibili degli ordini
    ORDER_STATUS: {
        PENDING: 'pending',
        CONFIRMED: 'confirmed',
        IN_PREPARATION: 'in_preparation',  // ← NUOVO
        READY: 'ready',
        DELIVERED: 'delivered',
        CANCELLED: 'cancelled'
    },

    // ==========================================
    // INIZIALIZZAZIONE
    // ==========================================

    async init() {
        await this.loadOrders();
        console.log("✅ Modulo Ordini inizializzato");
    },

    // ==========================================
    // CARICAMENTO DATI
    // ==========================================

    async loadOrders() {
        this.orders = await Storage.loadOrders();
        console.log(`📋 Caricati ${this.orders.length} ordini`);
    },

    // Ordini visibili (esclude quelli eliminati, che restano nel file solo
    // come "segno di cancellazione" per dirlo anche agli altri dispositivi)
    lista() {
        return (this.orders || []).filter(o => !o.deleted);
    },

    async saveOrders() {
        await Storage.saveOrders(this.orders);
        console.log("💾 Ordini salvati");
    },

    // ==========================================
    // UTILITY
    // ==========================================

    // Genera numero ordine sequenziale
    async generateOrderNumber(deliveryDate) {
        if (!deliveryDate) {
            deliveryDate = Utils.today();
        }

        // Ottieni prossimo numero dal counter centralizzato (dispenser)
        const nextNumber = await Storage.getNextOrderNumber(deliveryDate);

        // Formato: 1-08/12/2025
        const [year, month, day] = deliveryDate.split('-');
        return `${nextNumber}-${day}/${month}/${year}`;
    },



    // Calcola totale ordine
    calculateTotal(items) {
        if (!items || items.length === 0) return 0;

        return items.reduce((total, item) => {
            const quantity = parseFloat(item.quantity) || 0;
            const price = parseFloat(item.price) || 0;
            return total + (quantity * price);
        }, 0);
    },

    // ==========================================
    // OPERAZIONI CRUD
    // ==========================================

    // Crea nuovo ordine
    async createOrder(orderData) {  // ← AGGIUNGI async
        const order = {
            id: Utils.generateId(),
            orderNumber: await this.generateOrderNumber(orderData.deliveryDate),  // ← AGGIUNGI await
            customerId: orderData.customerId,
            items: orderData.items,
            totalAmount: this.calculateTotal(orderData.items),
            deposit: parseFloat(orderData.deposit) || 0,
            depositPaid: orderData.depositPaid || false,
            status: this.ORDER_STATUS.PENDING,
            deliveryDate: orderData.deliveryDate,
            deliveryTime: orderData.deliveryTime || '',
            deliveryPeriod: orderData.deliveryTime ? '' : (orderData.deliveryPeriod || ''),
            notes: orderData.notes || '',
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
        };

        this.orders.push(order);
        await this.saveOrders();  // ← AGGIUNGI await anche qui

        Utils.showToast("✅ Ordine creato!", "success");
        return order;
    },

    // Aggiorna ordine esistente
    async updateOrder(orderId, updates) {
        console.log("🔧 [DEBUG] updateOrder chiamata");
        console.log("   orderId:", orderId);
        console.log("   updates:", updates);

        const order = this.getOrderById(orderId);
        if (!order) {
            console.error("❌ Ordine non trovato!");
            return null;
        }

        console.log("📦 Ordine trovato:", order.orderNumber);
        console.log("   Data vecchia:", order.deliveryDate);
        console.log("   Data nuova:", updates.deliveryDate);
        console.log("   Sono uguali?", updates.deliveryDate === order.deliveryDate);

        // ✅ Se cambia la data di consegna, rigenera numero ordine
        if (updates.deliveryDate && updates.deliveryDate !== order.deliveryDate) {
            console.log("🔄 CAMBIO DATA RILEVATO!");

            const newOrderNumber = await this.generateOrderNumber(updates.deliveryDate);
            console.log("✅ Nuovo numero generato:", newOrderNumber);
            updates.orderNumber = newOrderNumber;
        } else {
            console.log("⏭️ Data NON cambiata, skip rigenera numero");
            console.log("   Motivo: updates.deliveryDate =", updates.deliveryDate);
            console.log("   Motivo: order.deliveryDate =", order.deliveryDate);
        }

        // Preserva flag prepared degli item esistenti
        let prodottiCambiati = false;
        if (updates.items) {
            updates.items = updates.items.map(newItem => {
                const oldItem = order.items.find(i => i.productId === newItem.productId);
                const stessaQuantita = oldItem && oldItem.quantity === newItem.quantity;
                if (!stessaQuantita) prodottiCambiati = true;
                return {
                    ...newItem,
                    prepared: oldItem ? oldItem.prepared : false,
                    preparedAt: oldItem ? oldItem.preparedAt : undefined,
                    assembled: oldItem && stessaQuantita ? !!oldItem.assembled : false,
                    // Le vaschette scritte in preparazione restano anche se si modifica l'ordine
                    ...(newItem.vaschette === undefined && oldItem && oldItem.vaschette ? { vaschette: oldItem.vaschette } : {})
                };
            });

            // ✅ RICALCOLA TOTALE se cambiano i prodotti
            console.log("🧮 Ricalcolo totale ordine...");
            updates.totalAmount = this.calculateTotal(updates.items);
            console.log(`   Vecchio totale: €${order.totalAmount}`);
            console.log(`   Nuovo totale: €${updates.totalAmount}`);
        }

        Object.assign(order, updates);
        order.updatedAt = new Date().toISOString();

        // Un ordine "pronto" a cui si aggiunge un prodotto non fatto, o si cambia una quantità, torna in lavorazione
        if (order.status === this.ORDER_STATUS.READY && (prodottiCambiati || (order.items || []).some(i => !i.prepared))) {
            order.status = this.ORDER_STATUS.IN_PREPARATION;
        }

        console.log("💾 Salvataggio ordine...");
        await this.saveOrders();
        console.log("✅ Ordine salvato:", order.orderNumber);
        console.log("   Totale finale: €" + order.totalAmount);

        return order;
    },

    // Elimina ordine
    deleteOrder(orderId) {
        const index = this.orders.findIndex(o => o.id === orderId && !o.deleted);

        if (index === -1) {
            Utils.showToast("Ordine non trovato", "error");
            return false;
        }

        if (confirm("Eliminare questo ordine?")) {
            // Non lo togliamo davvero: lo segniamo come eliminato, così anche
            // gli altri dispositivi lo nascondono e non lo rimettono più
            const adesso = new Date().toISOString();
            this.orders[index].deleted = true;
            this.orders[index].deletedAt = adesso;
            this.orders[index].updatedAt = adesso;
            this.saveOrders();
            Utils.showToast("✅ Ordine eliminato", "success");
            return true;
        }

        return false;
    },

    // ==========================================
    // GESTIONE STATO ORDINE
    // ==========================================

    // Cambia stato ordine
    changeOrderStatus(orderId, newStatus) {
        const order = this.getOrderById(orderId);

        if (!order) {
            Utils.showToast("Ordine non trovato", "error");
            return null;
        }

        // Già consegnato: un secondo tocco non deve dare di nuovo bollini, coupon e messaggi
        if (newStatus === this.ORDER_STATUS.DELIVERED && order.status === this.ORDER_STATUS.DELIVERED) {
            console.log('⏭️ Ordine già consegnato, nessuna azione ripetuta');
            return order;
        }

        order.status = newStatus;
        order.updatedAt = new Date().toISOString();

        if (newStatus === this.ORDER_STATUS.DELIVERED) {
            order.deliveredAt = new Date().toISOString();
        }

        this.saveOrders();

        // Fidelity - SOLO se NON c'è campagna coupon attiva
        let bolliniConsegna = null;
        if (newStatus === this.ORDER_STATUS.DELIVERED && FidelityModule) {
            // Con i coupon online sospesi (si danno cartacei) una campagna non blocca i bollini
            const hasCouponCampaign = SettingsModule.couponsAttivi() && CouponsModule.campaigns.some(c =>
                c.active &&
                this.isDateInCampaign(order.deliveryDate, c)
            );

            if (!SettingsModule.stampsAttivi()) {
                console.log('⏸️ Raccolta bollini sospesa - bollini non assegnati');
            } else if (!hasCouponCampaign) {
                const stampsToAdd = Math.floor(order.totalAmount / 20);
                if (stampsToAdd > 0) {
                    // I bollini finiscono dentro al messaggio di consegna (un solo messaggio al cliente)
                    const premiPrima = FidelityModule.getAvailableRewards(order.customerId).length;
                    const fidelityCliente = FidelityModule.addStamps(order.customerId, stampsToAdd, order.id, false);
                    if (fidelityCliente) {
                        bolliniConsegna = {
                            aggiunti: stampsToAdd,
                            attuali: fidelityCliente.stamps,
                            mancano: CONFIG.FIDELITY.STAMPS_FOR_REWARD - fidelityCliente.stamps,
                            premiDisponibili: FidelityModule.getAvailableRewards(order.customerId).length,
                            appenaSbloccati: Math.max(0, FidelityModule.getAvailableRewards(order.customerId).length - premiPrima)
                        };
                    }
                }
            } else {
                console.log('🎫 Coupon attivo - bollini non assegnati');
            }
        }

        // Assegna coupon automaticamente se consegna rientra in campagna attiva
        let couponAssigned = false;

        if (newStatus === this.ORDER_STATUS.DELIVERED && CouponsModule && SettingsModule.couponsAttivi()) {
            const activeCampaign = CouponsModule.campaigns.find(c =>
                c.active && this.isDateInCampaign(order.deliveryDate, c)
            );

            if (activeCampaign) {
                const customer = CustomersModule.getCustomerById(order.customerId);

                if (!customer?.coupons?.some(cp => cp.campaignId === activeCampaign.id)) {
                    CouponsModule.assignCoupon(order.customerId, activeCampaign.id);
                    couponAssigned = true;
                    console.log('🎫 Coupon assegnato automaticamente');

                    // Messaggio coupon (riquadro con pulsante da toccare)
                    if (customer && customer.phone) {
                        WhatsAppModule.chiediInvio(
                            '🎫 Coupon assegnato!\n\nMandare la card coupon al cliente su WhatsApp?',
                            () => {
                                const coupon = customer.coupons?.find(c => c.campaignId === activeCampaign.id);
                                if (coupon) {
                                    WhatsAppModule.sendCouponMessage(customer, coupon);
                                }
                            }
                        );
                    }
                }
            }
        }

        // Messaggio consegna (con link recensione Google): riquadro con pulsante da toccare
        if (newStatus === this.ORDER_STATUS.DELIVERED && WhatsAppModule) {
            const clienteConsegna = CustomersModule.getCustomerById(order.customerId);
            if (clienteConsegna && clienteConsegna.phone) {
                WhatsAppModule.chiediInvio(
                    bolliniConsegna
                        ? `📦 Ordine consegnato! (+${bolliniConsegna.aggiunti} bollini)\n\nMandare al cliente un solo messaggio con consegna e bollini?`
                        : '📦 Ordine consegnato!\n\nMandare la conferma di consegna al cliente su WhatsApp?',
                    () => WhatsAppModule.sendDeliveryNotification(order, bolliniConsegna)
                );
            }
        }

        const statusNames = {
            pending: "In attesa",
            confirmed: "Confermato",
            in_preparation: "In preparazione",
            ready: "Pronto",
            delivered: "Consegnato",
            cancelled: "Annullato"
        };

        Utils.showToast(`✅ Ordine → ${statusNames[newStatus]}`, "success");

        // ✅ Notifica app di ricaricare dashboard
        if (window.app && window.app.loadDashboard) {
            window.app.loadDashboard();
        }

        return order;
    },

    isDateInCampaign(deliveryDate, campaign) {
        if (!deliveryDate) return false;

        if (campaign.dateType === 'single' || campaign.dateType === 'multiple') {
            return campaign.dates.includes(deliveryDate);
        } else if (campaign.dateType === 'range') {
            return deliveryDate >= campaign.dateFrom && deliveryDate <= campaign.dateTo;
        }

        return false;
    },

    addModification(orderId, modifications) {
        const order = this.getOrderById(orderId);
        if (!order) return null;

        if (!order.modifications) {
            order.modifications = {
                toAdd: [],
                toRemove: [],
                createdAt: new Date().toISOString()
            };
        }

        if (modifications.toAdd) {
            modifications.toAdd.forEach(item => {
                order.modifications.toAdd.push({
                    ...item,
                    completed: false
                });
            });
        }

        if (modifications.toRemove) {
            modifications.toRemove.forEach(item => {
                order.modifications.toRemove.push({
                    ...item,
                    completed: false
                });
            });
        }

        this.saveOrders();
        Utils.showToast("✅ Modifiche registrate", "success");
        return order;
    },

    markModificationComplete(orderId, type, index) {
        const order = this.getOrderById(orderId);
        if (!order || !order.modifications) return;

        if (type === 'add') {
            order.modifications.toAdd[index].completed = true;
        } else {
            order.modifications.toRemove[index].completed = true;
        }

        // Controlla se tutte completate
        const allDone =
            order.modifications.toAdd.every(m => m.completed) &&
            order.modifications.toRemove.every(m => m.completed);

        if (allDone) {
            delete order.modifications;

            // ("Pronto" ora lo decide solo chi assembla l'ordine: niente passaggio automatico)
        }

        this.saveOrders();
        return order;
    },

    getOrdersWithModifications(date = null) {
        return this.lista().filter(o => {
            if (!o.modifications) return false;
            if (date && o.deliveryDate !== date) return false;

            const hasPending =
                o.modifications.toAdd.some(m => !m.completed) ||
                o.modifications.toRemove.some(m => !m.completed);

            return hasPending;
        });
    },

    // ==========================================
    // RICERCA E FILTRI
    // ==========================================

    // Trova ordine per ID
    getOrderById(orderId) {
        return this.lista().find(o => o.id === orderId);
    },

    // Ottieni ordini di un cliente
    getOrdersByCustomer(customerId) {
        return this.lista().filter(o => o.customerId === customerId);
    },

    // Ottieni ordini per stato
    getOrdersByStatus(status) {
        return this.lista().filter(o => o.status === status);
    },

    // Ottieni ordini per data di consegna
    getOrdersByDeliveryDate(date) {
        const dateStr = (typeof date === 'string' && /^\d{4}-\d{2}-\d{2}/.test(date)) ? date.slice(0, 10) : Utils.today(new Date(date));
        return this.lista().filter(o => {
            if (!o.deliveryDate) return false;
            return o.deliveryDate.startsWith(dateStr);
        });
    },

    // Ottieni totale prodotto per periodo
    getProductTotalByPeriod(productId, startDate, endDate) {
        const start = new Date(startDate);
        const end = new Date(endDate);

        let totalQuantity = 0;

        this.lista()
            .filter(o => {
                if (!o.deliveryDate) return false;
                const deliveryDate = new Date(o.deliveryDate);
                return deliveryDate >= start && deliveryDate <= end &&
                    o.status !== this.ORDER_STATUS.CANCELLED;
            })
            .forEach(order => {
                order.items.forEach(item => {
                    if (item.productId === productId) {
                        totalQuantity += parseFloat(item.quantity) || 0;
                    }
                });
            });

        return totalQuantity;
    },

    // Ottieni ordini che contengono un prodotto specifico in un periodo
    getOrdersByProductAndPeriod(productId, startDate, endDate) {
        const start = new Date(startDate);
        const end = new Date(endDate);

        return this.lista().filter(o => {
            if (!o.deliveryDate) return false;
            const deliveryDate = new Date(o.deliveryDate);

            const inPeriod = deliveryDate >= start && deliveryDate <= end;
            const hasProduct = o.items.some(item => item.productId === productId);

            return inPeriod && hasProduct && o.status !== this.ORDER_STATUS.CANCELLED;
        });
    },

    // Segna un prodotto come preparato / non preparato, annotando quando è successo.
    // Serve a far capire agli altri dispositivi quale modifica è la più recente.
    impostaPreparato(order, item, valore) {
        const adesso = new Date().toISOString();
        item.prepared = valore;
        item.preparedAt = adesso;
        if (!valore) item.assembled = false;
        order.updatedAt = adesso;
    },

    // Quante vaschette sono state preparate per un prodotto (0 = non indicato). Serve a organizzare l'assemblaggio.
    impostaVaschette(orderId, itemIndex, quante) {
        const order = this.getOrderById(orderId);
        if (!order || !order.items[itemIndex]) return false;
        if (order.status === this.ORDER_STATUS.DELIVERED || order.status === this.ORDER_STATUS.CANCELLED) return false;
        const n = Math.max(0, Math.min(99, parseInt(quante, 10) || 0));
        const item = order.items[itemIndex];
        if (n > 0) item.vaschette = n; else delete item.vaschette;
        order.updatedAt = new Date().toISOString();
        this.saveOrders();
        return true;
    },

    // In che punto del percorso è un ordine: 'prepare' (da preparare), 'assemble' (da assemblare),
    // 'ready' (pronto), 'delivered', 'cancelled'
    fase(order) {
        if (!order) return 'prepare';
        if (order.status === this.ORDER_STATUS.DELIVERED) return 'delivered';
        if (order.status === this.ORDER_STATUS.CANCELLED) return 'cancelled';
        if (order.status === this.ORDER_STATUS.READY) return 'ready';
        const items = order.items || [];
        return items.length > 0 && items.every(i => i.prepared) ? 'assemble' : 'prepare';
    },

    // Spunta / toglie "contenitore trovato" su un prodotto dell'ordine (solo se il prodotto è già stato preparato)
    setItemAssembled(orderId, itemIndex, valore) {
        const order = this.getOrderById(orderId);
        if (!order || !order.items[itemIndex]) return false;
        if (order.status === this.ORDER_STATUS.DELIVERED || order.status === this.ORDER_STATUS.CANCELLED) return false;
        const item = order.items[itemIndex];
        if (valore && !item.prepared) return false;
        item.assembled = !!valore;
        order.updatedAt = new Date().toISOString();
        this.saveOrders();
        return true;
    },

    // Quanti prodotti mancano prima di poter dire "assemblato" (non fatti o non spuntati)
    mancantiAssemblaggio(order) {
        return (order.items || []).filter(i => !i.prepared || !i.assembled).length;
    },

    // "✓ Ordine assemblato": l'ordine diventa Pronto (solo se tutti i prodotti sono fatti e spuntati)
    markOrderAssembled(orderId) {
        const order = this.getOrderById(orderId);
        if (!order) return false;
        if (order.status === this.ORDER_STATUS.DELIVERED || order.status === this.ORDER_STATUS.CANCELLED) return false;
        if (this.mancantiAssemblaggio(order) > 0) return false;
        this.changeOrderStatus(orderId, this.ORDER_STATUS.READY);
        return true;
    },

    // "↩️ Riapri": l'ordine pronto torna da assemblare (le spunte restano)
    riapriAssemblaggio(orderId) {
        const order = this.getOrderById(orderId);
        if (!order || order.status !== this.ORDER_STATUS.READY) return false;
        order.status = this.ORDER_STATUS.IN_PREPARATION;
        order.updatedAt = new Date().toISOString();
        this.saveOrders();
        return true;
    },

    markItemPrepared(orderId, itemIndex) {
        const order = this.getOrderById(orderId);
        if (!order) return;

        this.impostaPreparato(order, order.items[itemIndex], true);

        // "Pronto" non scatta più da solo: quando tutti i prodotti sono fatti l'ordine è "Da assemblare"
        this.saveOrders();
        return order;
    },

    unmarkItemPrepared(orderId, itemIndex) {
        const order = this.getOrderById(orderId);
        if (!order || !order.items[itemIndex]) return false;

        this.impostaPreparato(order, order.items[itemIndex], false);
        // Se l'ordine era "pronto", ora non lo è più: torna in preparazione
        if (order.status === this.ORDER_STATUS.READY) {
            order.status = this.ORDER_STATUS.IN_PREPARATION;
            order.updatedAt = new Date().toISOString();
        }
        this.saveOrders();
        console.log(`🔄 Item ${itemIndex} dell'ordine ${orderId} - preparazione annullata`);
        return true;
    },

    markAllItemsOfProductPrepared(productId, date) {
        const orders = this.getOrdersByDeliveryDate(date).filter(o =>
            o.status === 'pending' || o.status === 'in_preparation' || o.status === 'confirmed'
        );

        let marked = 0;
        orders.forEach(order => {
            order.items.forEach(item => {
                if (item.productId === productId) {
                    this.impostaPreparato(order, item, true);
                    marked++;
                }
            });

        });

        this.saveOrders();
        return marked;
    },

    // Ottieni ordini di oggi
    getTodayOrders() {
        const today = Utils.today();
        return this.getOrdersByDeliveryDate(today);
    },

    // Ottieni ordini attivi (non consegnati/annullati)
    getActiveOrders() {
        return this.lista().filter(o =>
            o.status !== this.ORDER_STATUS.DELIVERED &&
            o.status !== this.ORDER_STATUS.CANCELLED
        );
    },

    // Ottieni tutti gli ordini ordinati
    getAllOrders(sortBy = 'recent') {
        const sorted = [...this.lista()];

        switch (sortBy) {
            case 'recent':
                sorted.sort((a, b) =>
                    new Date(b.createdAt) - new Date(a.createdAt)
                );
                break;
            case 'delivery':
                sorted.sort((a, b) => {
                    if (!a.deliveryDate) return 1;
                    if (!b.deliveryDate) return -1;
                    return new Date(a.deliveryDate) - new Date(b.deliveryDate);
                });
                break;
            case 'delivery_with_order_number':
                // Ordina per data di consegna e poi per numero ordine (numericamente)
                sorted.sort((a, b) => {
                    // Prima confronta le date
                    if (!a.deliveryDate) return 1;
                    if (!b.deliveryDate) return -1;
                    const dateCompare = new Date(a.deliveryDate) - new Date(b.deliveryDate);

                    if (dateCompare !== 0) return dateCompare;

                    // Se stessa data, ordina per numero ordine (estrai numero prima del trattino)
                    const getOrderNum = (orderNumber) => {
                        if (!orderNumber) return 0;
                        const match = orderNumber.match(/^(\d+)-/);
                        return match ? parseInt(match[1]) : 0;
                    };

                    return getOrderNum(a.orderNumber) - getOrderNum(b.orderNumber);
                });
                break;
            case 'amount':
                sorted.sort((a, b) => b.totalAmount - a.totalAmount);
                break;
        }

        return sorted;
    },

    // ==========================================
    // CALCOLI E STATISTICHE
    // ==========================================

    // Calcola totale ordine
    calculateOrderTotal(items) {
        if (!items || items.length === 0) return 0;

        return items.reduce((total, item) => {
            return total + (item.price * item.quantity);
        }, 0);
    },

    // Ottieni fatturato totale
    getTotalRevenue(status = null) {
        let ordersToCount = this.lista();

        if (status) {
            ordersToCount = this.getOrdersByStatus(status);
        }

        return ordersToCount.reduce((total, order) => {
            return total + order.totalAmount;
        }, 0);
    },

    // Ottieni fatturato per periodo
    getRevenueByPeriod(startDate, endDate) {
        const start = new Date(startDate);
        const end = new Date(endDate);

        return this.lista()
            .filter(o => {
                const orderDate = new Date(o.createdAt);
                return orderDate >= start && orderDate <= end;
            })
            .reduce((total, order) => total + order.totalAmount, 0);
    },

    // Ottieni statistiche ordini
    getOrdersStats() {
        return {
            total: this.lista().length,
            pending: this.getOrdersByStatus(this.ORDER_STATUS.PENDING).length,
            confirmed: this.getOrdersByStatus(this.ORDER_STATUS.CONFIRMED).length,
            ready: this.getOrdersByStatus(this.ORDER_STATUS.READY).length,
            delivered: this.getOrdersByStatus(this.ORDER_STATUS.DELIVERED).length,
            cancelled: this.getOrdersByStatus(this.ORDER_STATUS.CANCELLED).length,
            active: this.getActiveOrders().length,
            todayOrders: this.getTodayOrders().length,
            totalRevenue: this.getTotalRevenue(),
            deliveredRevenue: this.getTotalRevenue(this.ORDER_STATUS.DELIVERED)
        };
    },

    // ==========================================
    // VALIDAZIONE
    // ==========================================

    validateOrder(orderData) {
        const errors = [];

        if (!orderData.customerId) {
            errors.push("Cliente obbligatorio");
        }

        if (!orderData.items || orderData.items.length === 0) {
            errors.push("Aggiungi almeno un prodotto");
        }

        if (orderData.items) {
            orderData.items.forEach((item, index) => {
                if (!item.productId) {
                    errors.push(`Prodotto ${index + 1}: ID mancante`);
                }
                if (!item.quantity || item.quantity <= 0) {
                    errors.push(`Prodotto ${index + 1}: Quantità non valida`);
                }
            });
        }

        return {
            isValid: errors.length === 0,
            errors: errors
        };
    },

    // ==========================================
    // UTILITY
    // ==========================================

    // Conta ordini totali
    getOrdersCount() {
        return this.lista().length;
    },

    // Ottieni valore medio ordine
    getAverageOrderValue() {
        if (this.lista().length === 0) return 0;
        return this.getTotalRevenue() / this.lista().length;
    },

    // Formatta dettagli ordine per visualizzazione
    formatOrderDetails(orderId) {
        const order = this.getOrderById(orderId);
        if (!order) return null;

        const customer = CustomersModule ?
            CustomersModule.getCustomerById(order.customerId) : null;

        const items = order.items.map(item => {
            const product = ProductsModule ?
                ProductsModule.getProductById(item.productId) : null;

            return {
                ...item,
                productName: product ? product.name : 'Prodotto sconosciuto'
            };
        });

        return {
            ...order,
            customerName: customer ?
                `${customer.firstName} ${customer.lastName}` :
                'Cliente sconosciuto',
            items: items
        };
    }
};

// Rendi il modulo disponibile globalmente
window.OrdersModule = OrdersModule;

console.log("✅ Modulo Ordini caricato");
