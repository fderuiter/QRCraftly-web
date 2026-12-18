import React, { useState } from "react";
import { type PaymentData, CryptoNetwork, describeViolation } from "@/packages/qr-payload/core";
import { TextField, SelectField } from "../ui/FormFields";
import { SegmentedControl, type SegmentedOption } from "../ui/SegmentedControl";
import { isDangerousUrl } from "@/packages/core/security";
import { FormBlock } from "../ui/FormBlock";
import {
  PAYMENT_NETWORK_CAPABILITIES,
  checkCryptoAddress,
  isValidIban,
  paymentAmountError,
  upiVpaError,
} from "@/packages/qr-payload/payment";

type SepaRemittanceMode = "unstructured" | "structured";

const SEPA_REMITTANCE_OPTIONS: readonly SegmentedOption<SepaRemittanceMode>[] = [
  { value: "unstructured", label: "Unstructured Text" },
  { value: "structured", label: "Structured Reference" },
];

const SEPA_REMITTANCE_HELP_ID = "payment-remittance-help";

interface PaymentInputProps {
  data: PaymentData;
  onChange: (updates: Partial<PaymentData>) => void;
}

export const PaymentInput: React.FC<PaymentInputProps> = ({
  data,
  onChange,
}) => {
  const capabilities = PAYMENT_NETWORK_CAPABILITIES[data.network];
  const currentAddress = capabilities.usesIban ? (data.iban ?? "") : data.address;
  // Checksums fail on every half-typed address, so they are judged once the field is left.
  const [addressLeft, setAddressLeft] = useState(false);
  const isSepa = data.network === CryptoNetwork.EPC_SEPA;
  const isUpi = data.network === CryptoNetwork.UPI;
  // The payee-name error waits until the field is left, so it does not fire while the name is typed (#1435).
  const [nameBlurred, setNameBlurred] = useState(false);
  const [remittanceMode, setRemittanceMode] = useState<SepaRemittanceMode>(() =>
    data.remittanceReference?.trim() && !data.label?.trim() ? "structured" : "unstructured"
  );
  const [prevRemittanceRef, setPrevRemittanceRef] = useState(data.remittanceReference);
  const [prevLabel, setPrevLabel] = useState(data.label);

  // Sync mode when an external hydration populates only one remittance field.
  if (data.remittanceReference !== prevRemittanceRef || data.label !== prevLabel) {
    setPrevRemittanceRef(data.remittanceReference);
    setPrevLabel(data.label);
    if (data.remittanceReference?.trim() && !data.label?.trim() && remittanceMode !== "structured") {
      setRemittanceMode("structured");
    } else if (data.label?.trim() && !data.remittanceReference?.trim() && remittanceMode !== "unstructured") {
      setRemittanceMode("unstructured");
    }
  }

  const hasSepaRemittanceConflict =
    isSepa && Boolean(data.remittanceReference?.trim() && data.label?.trim());
  const remittanceError = hasSepaRemittanceConflict
    ? describeViolation("SEPA_REMITTANCE_CONFLICT_VIOLATION")
    : undefined;

  const handleRemittanceModeChange = (nextMode: SepaRemittanceMode) => {
    if (nextMode === remittanceMode) return;
    setRemittanceMode(nextMode);
    if (nextMode === "structured" && data.label) {
      onChange({ label: "" });
    } else if (nextMode === "unstructured" && data.remittanceReference) {
      onChange({ remittanceReference: "" });
    }
  };

  const addressError = currentAddress && isDangerousUrl(currentAddress)
    ? "Unsafe URL scheme or malicious protocol detected."
    : !currentAddress && isSepa && (data.name || "").trim()
      ? "A SEPA transfer code needs the beneficiary's IBAN."
    : !addressLeft
      ? undefined
    : currentAddress &&
        capabilities.isCrypto &&
        checkCryptoAddress(data.network, currentAddress) === "invalid"
      ? "This address does not pass its built-in check: it has a typo or is not a real address. Money sent to it can be lost. You can still make the code."
      : currentAddress &&
          capabilities.usesIban &&
          !isValidIban(currentAddress)
        ? "This IBAN does not pass its checksum or format check. Double-check for typos."
        : isUpi
          ? upiVpaError(currentAddress) ?? undefined
          : undefined;

  return (
    <FormBlock legend="Payment Options">

      <SelectField
        id="payment-network"
        label="Currency / Network"
        value={data.network}
        onChange={(e) => {
          const nextNetwork = Object.values(CryptoNetwork).find((n) => n === e.target.value);
          if (nextNetwork) {
            setAddressLeft(false);
            setNameBlurred(false);
            onChange({ network: nextNetwork });
          }
        }}
      >
        <option value={CryptoNetwork.BITCOIN}>Bitcoin (BTC)</option>
        <option value={CryptoNetwork.ETHEREUM}>Ethereum (ETH)</option>
        <option value={CryptoNetwork.SOLANA}>Solana (SOL)</option>
        <option value={CryptoNetwork.LITECOIN}>Litecoin (LTC)</option>
        <option value={CryptoNetwork.EPC_SEPA}>SEPA Credit Transfer (EPC QR)</option>
        <option value={CryptoNetwork.UPI}>UPI (India)</option>
        <option value={CryptoNetwork.PAYPAL}>PayPal</option>
        <option value={CryptoNetwork.VENMO}>Venmo</option>
        <option value={CryptoNetwork.CASH_APP}>Cash App</option>
        <option value={CryptoNetwork.CUSTOM}>Custom / Raw Address</option>
      </SelectField>

      <TextField
        id="payment-address"
        label={capabilities.addressLabel}
        type="text"
        maxLength={capabilities.addressMaxLength}
        placeholder={capabilities.addressPlaceholder}
        value={currentAddress}
        onChange={(e) => {
          const val = e.target.value;
          if (capabilities.usesIban) {
            onChange({ iban: val });
          } else {
            onChange({ address: val });
          }
        }}
        onBlur={() => setAddressLeft(true)}
        error={addressError}
      />

      {capabilities.supportsName && (
        <TextField
          id="payment-name"
          label={capabilities.nameLabel ?? "Name"}
          type="text"
          maxLength={capabilities.nameMaxLength}
          placeholder="e.g. Jane Doe"
          value={data.name || ""}
          onChange={(e) => onChange({ name: e.target.value })}
          onBlur={isUpi ? () => setNameBlurred(true) : undefined}
          required={capabilities.nameRequired}
          error={
            isSepa && !(data.name || "").trim() && currentAddress
              ? "A SEPA transfer code needs the beneficiary's name."
              : isUpi && nameBlurred && !(data.name || "").trim()
                ? "A UPI payment code needs the payee's name."
                : undefined
          }
        />
      )}

      {capabilities.supportsBic && (
        <TextField
          id="payment-bic"
          label="BIC / SWIFT"
          contextualLabel="Optional"
          type="text"
          maxLength={11}
          placeholder="e.g. MIDLGB22"
          value={data.bic || ""}
          onChange={(e) => onChange({ bic: e.target.value })}
        />
      )}

      {capabilities.supportsPurpose && (
        <TextField
          id="payment-purpose"
          label="Purpose Code"
          contextualLabel="Optional"
          type="text"
          maxLength={4}
          placeholder="e.g. GDDS"
          value={data.purpose || ""}
          onChange={(e) => onChange({ purpose: e.target.value })}
        />
      )}

      {capabilities.supportsVenmoTxn && (
        <SelectField
          id="payment-venmo-txn"
          label="Transaction Type"
          value={data.venmoTxn || "pay"}
          onChange={(e) =>
            onChange({ venmoTxn: e.target.value === "charge" ? "charge" : "pay" })
          }
        >
          <option value="pay">Pay</option>
          <option value="charge">Charge (Request)</option>
        </SelectField>
      )}

      {capabilities.supportsAmount && (
        <TextField
          id="payment-amount"
          label={capabilities.amountLabel ?? "Amount"}
          contextualLabel="Optional"
          type="number"
          step="any"
          min="0"
          max="999999999"
          placeholder="0.00"
          value={data.amount || ""}
          onChange={(e) => onChange({ amount: e.target.value })}
          error={paymentAmountError(data.amount, data.network) ?? undefined}
        />
      )}

      {isSepa && capabilities.supportsRemittanceReference && capabilities.supportsLabel ? (
        <div className="space-y-3">
          <div>
            <span
              id="payment-remittance-mode-label"
              className="mb-1 block text-sm font-medium text-fg-soft"
            >
              Remittance
              <span className="ml-2 text-xs font-normal text-fg-muted">
                (Optional)
              </span>
            </span>
            <SegmentedControl
              labelledBy="payment-remittance-mode-label"
              options={SEPA_REMITTANCE_OPTIONS}
              value={remittanceMode}
              onChange={handleRemittanceModeChange}
            />
          </div>

          <div>
            {remittanceMode === "structured" ? (
              <TextField
                id="payment-remittance-reference"
                label="Remittance Reference"
                contextualLabel="Optional"
                type="text"
                maxLength={35}
                placeholder="e.g. RF18539007547034"
                value={data.remittanceReference || ""}
                onChange={(e) => onChange({ remittanceReference: e.target.value })}
                aria-describedby={SEPA_REMITTANCE_HELP_ID}
                error={remittanceError}
              />
            ) : (
              <TextField
                id="payment-label"
                label={capabilities.labelFieldLabel ?? "Remittance Information / Note"}
                contextualLabel="Optional"
                type="text"
                maxLength={capabilities.labelMaxLength}
                placeholder={capabilities.labelPlaceholder ?? "e.g. Invoice 123"}
                value={data.label || ""}
                onChange={(e) => onChange({ label: e.target.value })}
                aria-describedby={SEPA_REMITTANCE_HELP_ID}
                error={remittanceError}
              />
            )}
            <p id={SEPA_REMITTANCE_HELP_ID} className="mt-1.5 text-xs text-fg-muted">
              EPC SEPA codes include either a structured reference or an unstructured note, not both.
            </p>
          </div>
        </div>
      ) : (
        capabilities.supportsLabel && (
          <TextField
            id="payment-label"
            label={capabilities.labelFieldLabel ?? "Label / Note"}
            contextualLabel="Optional"
            type="text"
            maxLength={capabilities.labelMaxLength}
            placeholder={capabilities.labelPlaceholder ?? "e.g. Donation"}
            value={data.label || ""}
            onChange={(e) => onChange({ label: e.target.value })}
          />
        )
      )}
    </FormBlock>
  );
};
