;; Cross-Chain Remittance Platform
;; A decentralized platform for international money transfers with lower fees

;; Constants
(define-constant CONTRACT_OWNER tx-sender)
(define-constant ERR_NOT_AUTHORIZED (err u100))
(define-constant ERR_INVALID_AMOUNT (err u101))
(define-constant ERR_TRANSFER_NOT_FOUND (err u102))
(define-constant ERR_ALREADY_CLAIMED (err u103))
(define-constant ERR_INSUFFICIENT_BALANCE (err u104))
(define-constant ERR_INVALID_RECIPIENT (err u105))
(define-constant ERR_EXPIRED (err u106))
(define-constant ERR_NOT_EXPIRED (err u107))
(define-constant ERR_INVALID_PROOF (err u108))

;; Minimum transfer amount (in microSTX)
(define-constant MIN_TRANSFER_AMOUNT u1000000) ;; 1 STX

;; Platform fee percentage (basis points, 100 = 1%)
(define-constant PLATFORM_FEE_BPS u50) ;; 0.5%

;; Data Variables
(define-data-var next-transfer-id uint u1)
(define-data-var platform-balance uint u0)
(define-data-var total-transfers uint u0)
(define-data-var total-volume uint u0)

;; Maps
(define-map transfers
    { transfer-id: uint }
    {
        sender: principal,
        recipient-address: (buff 64), ;; Cross-chain address as buffer
        amount: uint,
        fee: uint,
        destination-chain: (string-ascii 20),
        status: (string-ascii 20), ;; "pending", "confirmed", "claimed", "refunded", "expired"
        created-at: uint, ;; Using nonce as timestamp proxy
        expires-at: uint, ;; Expiry nonce
        confirmation-hash: (optional (buff 32)), ;; Cross-chain transaction hash
        notes: (string-utf8 200)
    }
)

;; Track user transfers
(define-map user-transfers
    { user: principal }
    { transfer-ids: (list 100 uint), count: uint }
)

;; Cross-chain validators (oracles)
(define-map validators
    { validator: principal }
    { is-active: bool, confirmations: uint }
)

;; Transfer confirmations from validators
(define-map transfer-confirmations
    { transfer-id: uint, validator: principal }
    { confirmed: bool, tx-hash: (buff 32) }
)

;; Public Functions

;; Initialize a cross-chain remittance transfer
(define-public (initiate-transfer 
    (recipient-address (buff 64))
    (destination-chain (string-ascii 20))
    (notes (string-utf8 200)))
    (let
        (
            (transfer-id (var-get next-transfer-id))
            (amount (stx-get-balance tx-sender))
            (min-required (+ MIN_TRANSFER_AMOUNT (/ (* MIN_TRANSFER_AMOUNT PLATFORM_FEE_BPS) u10000)))
        )
        
        ;; Validate inputs
        (asserts! (>= amount min-required) ERR_INVALID_AMOUNT)
        (asserts! (> (len recipient-address) u0) ERR_INVALID_RECIPIENT)
        
        (let
            (
                (transfer-amount (- amount (/ (* amount PLATFORM_FEE_BPS) u10000)))
                (fee (/ (* amount PLATFORM_FEE_BPS) u10000))
                (expiry-nonce (+ (get-nonce) u1000)) ;; Expires after ~1000 transactions
            )
            
            ;; Transfer STX to contract (including fee)
            (try! (stx-transfer? amount tx-sender (as-contract tx-sender)))
            
            ;; Create transfer record
            (map-set transfers
                { transfer-id: transfer-id }
                {
                    sender: tx-sender,
                    recipient-address: recipient-address,
                    amount: transfer-amount,
                    fee: fee,
                    destination-chain: destination-chain,
                    status: "pending",
                    created-at: (get-nonce),
                    expires-at: expiry-nonce,
                    confirmation-hash: none,
                    notes: notes
                }
            )
            
            ;; Update user transfers
            (update-user-transfers tx-sender transfer-id)
            
            ;; Update contract state
            (var-set next-transfer-id (+ transfer-id u1))
            (var-set platform-balance (+ (var-get platform-balance) fee))
            (var-set total-transfers (+ (var-get total-transfers) u1))
            (var-set total-volume (+ (var-get total-volume) transfer-amount))
            
            (print {
                event: "transfer-initiated",
                transfer-id: transfer-id,
                sender: tx-sender,
                amount: transfer-amount,
                destination: destination-chain
            })
            
            (ok transfer-id)
        )
    )
)

;; Confirm cross-chain transfer completion (called by validators)
(define-public (confirm-transfer 
    (transfer-id uint) 
    (tx-hash (buff 32)))
    (let
        (
            (transfer (unwrap! (map-get? transfers { transfer-id: transfer-id }) ERR_TRANSFER_NOT_FOUND))
        )
        
        ;; Only active validators can confirm
        (asserts! (is-validator-active tx-sender) ERR_NOT_AUTHORIZED)
        (asserts! (is-eq (get status transfer) "pending") ERR_ALREADY_CLAIMED)
        
        ;; Record confirmation
        (map-set transfer-confirmations
            { transfer-id: transfer-id, validator: tx-sender }
            { confirmed: true, tx-hash: tx-hash }
        )
        
        ;; Check if we have enough confirmations (require 1 for simplicity)
        (if (>= (get-confirmation-count transfer-id) u1)
            (begin
                ;; Update transfer status
                (map-set transfers
                    { transfer-id: transfer-id }
                    (merge transfer { 
                        status: "confirmed",
                        confirmation-hash: (some tx-hash)
                    })
                )
                
                (print {
                    event: "transfer-confirmed",
                    transfer-id: transfer-id,
                    tx-hash: tx-hash,
                    validator: tx-sender
                })
                
                (ok true)
            )
            (ok false)
        )
    )
)

;; Refund expired transfers
(define-public (refund-transfer (transfer-id uint))
    (let
        (
            (transfer (unwrap! (map-get? transfers { transfer-id: transfer-id }) ERR_TRANSFER_NOT_FOUND))
        )
        
        ;; Only sender can refund their own transfer
        (asserts! (is-eq tx-sender (get sender transfer)) ERR_NOT_AUTHORIZED)
        (asserts! (is-eq (get status transfer) "pending") ERR_ALREADY_CLAIMED)
        
        ;; Check if expired (using nonce comparison as proxy for time)
        (asserts! (>= (get-nonce) (get expires-at transfer)) ERR_NOT_EXPIRED)
        
        ;; Refund the amount (minus fee that stays with platform)
        (try! (as-contract (stx-transfer? (get amount transfer) tx-sender (get sender transfer))))
        
        ;; Update transfer status
        (map-set transfers
            { transfer-id: transfer-id }
            (merge transfer { status: "refunded" })
        )
        
        (print {
            event: "transfer-refunded",
            transfer-id: transfer-id,
            amount: (get amount transfer)
        })
        
        (ok true)
    )
)

;; Emergency cancel by sender (before confirmation)
(define-public (cancel-transfer (transfer-id uint))
    (let
        (
            (transfer (unwrap! (map-get? transfers { transfer-id: transfer-id }) ERR_TRANSFER_NOT_FOUND))
        )
        
        ;; Only sender can cancel their own transfer
        (asserts! (is-eq tx-sender (get sender transfer)) ERR_NOT_AUTHORIZED)
        (asserts! (is-eq (get status transfer) "pending") ERR_ALREADY_CLAIMED)
        
        ;; Refund full amount including fee (emergency measure)
        (try! (as-contract (stx-transfer? (+ (get amount transfer) (get fee transfer)) tx-sender (get sender transfer))))
        
        ;; Update transfer status
        (map-set transfers
            { transfer-id: transfer-id }
            (merge transfer { status: "cancelled" })
        )
        
        ;; Deduct fee from platform balance
        (var-set platform-balance (- (var-get platform-balance) (get fee transfer)))
        
        (print {
            event: "transfer-cancelled",
            transfer-id: transfer-id,
            refund-amount: (+ (get amount transfer) (get fee transfer))
        })
        
        (ok true)
    )
)

;; Admin functions
(define-public (add-validator (validator principal))
    (begin
        (asserts! (is-eq tx-sender CONTRACT_OWNER) ERR_NOT_AUTHORIZED)
        (map-set validators
            { validator: validator }
            { is-active: true, confirmations: u0 }
        )
        (ok true)
    )
)

(define-public (remove-validator (validator principal))
    (begin
        (asserts! (is-eq tx-sender CONTRACT_OWNER) ERR_NOT_AUTHORIZED)
        (map-set validators
            { validator: validator }
            { is-active: false, confirmations: u0 }
        )
        (ok true)
    )
)

(define-public (withdraw-fees (amount uint))
    (begin
        (asserts! (is-eq tx-sender CONTRACT_OWNER) ERR_NOT_AUTHORIZED)
        (asserts! (<= amount (var-get platform-balance)) ERR_INSUFFICIENT_BALANCE)
        
        (try! (as-contract (stx-transfer? amount tx-sender CONTRACT_OWNER)))
        (var-set platform-balance (- (var-get platform-balance) amount))
        
        (ok true)
    )
)

;; Read-only functions
(define-read-only (get-transfer (transfer-id uint))
    (map-get? transfers { transfer-id: transfer-id })
)

(define-read-only (get-user-transfers (user principal))
    (map-get? user-transfers { user: user })
)

(define-read-only (is-validator-active (validator principal))
    (match (map-get? validators { validator: validator })
        validator-info (get is-active validator-info)
        false
    )
)

(define-read-only (get-confirmation-count (transfer-id uint))
    (fold check-confirmation 
        (list tx-sender) ;; In real implementation, this would be a list of all validators
        u0
    )
)

(define-read-only (get-platform-stats)
    {
        total-transfers: (var-get total-transfers),
        total-volume: (var-get total-volume),
        platform-balance: (var-get platform-balance),
        next-transfer-id: (var-get next-transfer-id)
    }
)

(define-read-only (calculate-fee (amount uint))
    (/ (* amount PLATFORM_FEE_BPS) u10000)
)

(define-read-only (get-nonce)
    ;; Using a simple counter as timestamp proxy since block-height is unavailable
    (var-get next-transfer-id)
)

;; Private functions
(define-private (update-user-transfers (user principal) (transfer-id uint))
    (let
        (
            (current-transfers (default-to { transfer-ids: (list), count: u0 } 
                               (map-get? user-transfers { user: user })))
        )
        (map-set user-transfers
            { user: user }
            {
                transfer-ids: (unwrap-panic (as-max-len? 
                              (append (get transfer-ids current-transfers) transfer-id) u100)),
                count: (+ (get count current-transfers) u1)
            }
        )
    )
)

(define-private (check-confirmation (validator principal) (count uint))
    (if (match (map-get? transfer-confirmations { transfer-id: u1, validator: validator })
            confirmation (get confirmed confirmation)
            false)
        (+ count u1)
        count
    )
)

;; Initialize contract with owner as first validator
(map-set validators
    { validator: CONTRACT_OWNER }
    { is-active: true, confirmations: u0 }
)