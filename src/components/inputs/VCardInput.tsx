import React, { useState } from "react";
import { QRType } from "@/packages/core/types";
import type { VCardData } from "@/packages/qr-payload/core";
import { TextField, TextAreaField, SelectField } from "../ui/FormFields";
import { LinkHints, hintsId } from "./FieldHints";
import { VCardContract, cardFieldsFor, vCardFieldError, VCARD_SOCIAL_FIELDS, VCARD_SOCIAL_NETWORKS } from "@/packages/qr-payload/vcard";
import type { InputRuntime } from "./inputRuntimes";
import { FormBlock } from "../ui/FormBlock";
import { ContactFileDownload } from './ContactFileDownload';
import { VCardFileImport } from "./VCardFileImport";
import { useLatestSelection } from "@/hooks/useLatestSelection";
import {
  GRID_TWO_COLUMNS_CLASSES,
  SUB_CONTAINER_SPACING_CLASSES,
} from "../ui/styles";

/** Refuses the first card field its version cannot hold. */
const validateVCard = (vcard: VCardData): string | null => {
  for (const field of cardFieldsFor(vcard.version)) {
    const error = vCardFieldError(field, vcard[field]);
    if (error) return error;
  }
  return null;
};

/** Payload contract and form validator co-located with the vCard input chunk. */
export const vcardInputRuntime: InputRuntime<typeof QRType.VCARD> = {
  type: QRType.VCARD,
  contract: VCardContract,
  validate: validateVCard,
};

interface VCardInputProps {
  data: VCardData;
  onChange: (updates: Partial<VCardData>) => void;
}

export const VCardInput: React.FC<VCardInputProps> = ({ data, onChange }) => {
  const firstNameError = vCardFieldError("firstName", data.firstName);
  const lastNameError = vCardFieldError("lastName", data.lastName);
  const phoneError = vCardFieldError("phone", data.phone);
  const workPhoneError = vCardFieldError("workPhone", data.workPhone);
  const homePhoneError = vCardFieldError("homePhone", data.homePhone);
  const faxError = vCardFieldError("fax", data.fax);
  const noteError = vCardFieldError("note", data.note);
  const emailError = vCardFieldError("email", data.email);
  const orgError = vCardFieldError("organization", data.organization);
  const titleError = vCardFieldError("title", data.title);
  const websiteError = vCardFieldError("website", data.website);
  const photoError = vCardFieldError("photo", data.photo);
  const streetError = vCardFieldError("street", data.street);
  const cityError = vCardFieldError("city", data.city);
  const stateError = vCardFieldError("state", data.state);
  const zipError = vCardFieldError("zip", data.zip);
  const countryError = vCardFieldError("country", data.country);
  // A half-typed profile link is not yet on its network's host, so its error waits for blur (#1435).
  const [blurredSocials, setBlurredSocials] = useState<ReadonlySet<string>>(() => new Set());
  const isMeCard = data.version === "mecard";
  // A field typed while a contact file is still being read wins: that file is dropped (#1705).
  const fileImport = useLatestSelection();
  const [importPending, setImportPending] = useState(false);
  const edit = (updates: Partial<VCardData>) => {
    fileImport.retire();
    setImportPending(false);
    onChange(updates);
  };

  // A file replaces the whole contact, so fields the file does not have are cleared too.
  const importFields = (fields: Omit<VCardData, "version">) => {
    const cleared: Partial<VCardData> = {
      workPhone: "",
      homePhone: "",
      fax: "",
      note: "",
    };
    for (const field of VCARD_SOCIAL_FIELDS) cleared[field] = "";
    setBlurredSocials(new Set());
    onChange({ ...cleared, ...fields });
  };

  return (
    <FormBlock legend="Contact Details (vCard)">
      <VCardFileImport onImport={importFields} selection={fileImport} onPendingChange={setImportPending} />
      <ContactFileDownload contact={data} importPending={importPending} />

      <SelectField
        id="vcard-version"
        label="QR contact format"
        value={data.version || "3.0"}
        onChange={(e) => {
          const versions: readonly NonNullable<VCardData["version"]>[] = ["3.0", "4.0", "2.1", "mecard"];
          const nextVersion = versions.find((v) => v === e.target.value);
          if (nextVersion) onChange({ version: nextVersion });
        }}
      >
        <option value="3.0">vCard 3.0 (Standard)</option>
        <option value="4.0">vCard 4.0 (Modern RFC 6350)</option>
        <option value="2.1">vCard 2.1 (Legacy)</option>
        <option value="mecard">MECard (Compact / NTT DoCoMo)</option>
      </SelectField>

      <div className={GRID_TWO_COLUMNS_CLASSES}>
        <TextField
          id="vcard-firstname"
          name="firstName"
          label="First Name"
          autoComplete="given-name"
          maxLength={100}
          placeholder="e.g. Jane"
          value={data.firstName}
          onChange={(e) => edit({ firstName: e.target.value })}
          error={firstNameError}
        />
        <TextField
          id="vcard-lastname"
          name="lastName"
          label="Last Name"
          autoComplete="family-name"
          maxLength={100}
          placeholder="e.g. Doe"
          value={data.lastName}
          onChange={(e) => edit({ lastName: e.target.value })}
          error={lastNameError}
        />
      </div>

      <div className={GRID_TWO_COLUMNS_CLASSES}>
        <TextField
          id="vcard-phone"
          name="phone"
          label="Mobile Phone"
          autoComplete="tel"
          type="tel"
          maxLength={20}
          placeholder="+1 555 000 0000"
          value={data.phone}
          onChange={(e) => edit({ phone: e.target.value })}
          error={phoneError}
        />
        <TextField
          id="vcard-work-phone"
          name="workPhone"
          label="Work Phone"
          autoComplete="tel"
          type="tel"
          maxLength={20}
          placeholder="+1 555 000 0001"
          value={data.workPhone || ""}
          onChange={(e) => edit({ workPhone: e.target.value })}
          error={workPhoneError}
        />
        <TextField
          id="vcard-home-phone"
          name="homePhone"
          label="Home Phone"
          autoComplete="tel"
          type="tel"
          maxLength={20}
          placeholder="+1 555 000 0002"
          value={data.homePhone || ""}
          onChange={(e) => edit({ homePhone: e.target.value })}
          error={homePhoneError}
        />
        <TextField
          id="vcard-fax"
          name="fax"
          label="Fax"
          autoComplete="tel"
          type="tel"
          maxLength={20}
          placeholder="+1 555 000 0003"
          value={data.fax || ""}
          onChange={(e) => edit({ fax: e.target.value })}
          error={faxError}
        />
      </div>
      {isMeCard && (
        <p className="mt-1 text-xs text-fg-muted">
          MECard omits phone type labels and encodes each number as a plain TEL entry.
        </p>
      )}

      <TextField
        id="vcard-email"
        name="email"
        label="Email"
        autoComplete="email"
        type="email"
        maxLength={254}
        placeholder="name@example.com"
        value={data.email}
        onChange={(e) => edit({ email: e.target.value })}
        error={emailError}
      />

      <TextField
        id="vcard-org"
        name="organization"
        label="Company / Organization"
        autoComplete="organization"
        maxLength={100}
        placeholder="e.g. Acme Corp"
        value={data.organization}
        onChange={(e) => edit({ organization: e.target.value })}
        error={orgError}
      />

      <TextField
        id="vcard-title"
        name="title"
        label="Job Title"
        autoComplete="organization-title"
        maxLength={100}
        placeholder="e.g. Software Engineer"
        value={data.title}
        onChange={(e) => edit({ title: e.target.value })}
        error={titleError}
      />

      <TextField
        id="vcard-website"
        name="website"
        label="Website"
        autoComplete="url"
        type="url"
        maxLength={2048}
        placeholder="https://example.com"
        value={data.website}
        onChange={(e) => edit({ website: e.target.value })}
        error={websiteError}
        aria-describedby={hintsId("vcard-website")}
      />
      <LinkHints fieldId="vcard-website" address={websiteError ? "" : data.website} />

      {!isMeCard && (
        <>
          <TextField
            id="vcard-photo"
            name="photo"
            label="Profile Photo URL"
            autoComplete="url"
            type="url"
            maxLength={2048}
            placeholder="https://example.com/avatar.jpg"
            value={data.photo || ""}
            onChange={(e) => edit({ photo: e.target.value })}
            error={photoError}
            aria-describedby={hintsId("vcard-photo")}
          />
          <p className="mt-1 text-xs text-fg-muted">Some phones don't load linked photos.</p>
          <LinkHints fieldId="vcard-photo" address={photoError ? "" : (data.photo || "")} />
        </>
      )}

      <FormBlock legend="Social Profiles" isSubFieldset={true}>
        {isMeCard ? (
          <p className="text-xs text-fg-muted">Social profiles are saved in vCard formats only. MECard leaves them out.</p>
        ) : (
          <div className={GRID_TWO_COLUMNS_CLASSES}>
            {VCARD_SOCIAL_FIELDS.map((field) => {
              const network = VCARD_SOCIAL_NETWORKS[field];
              return (
                <TextField
                  key={field}
                  id={`vcard-${field}`}
                  name={field}
                  label={network.name}
                  contextualLabel="Optional"
                  autoComplete="off"
                  maxLength={2048}
                  placeholder={`@user or ${network.hosts[0]}/…`}
                  value={data[field] || ""}
                  onChange={(e) => edit({ [field]: e.target.value })}
                  onBlur={() => setBlurredSocials((prev) => new Set(prev).add(field))}
                  error={blurredSocials.has(field) ? vCardFieldError(field, data[field]) : undefined}
                />
              );
            })}
          </div>
        )}
      </FormBlock>

      <FormBlock legend="Address" isSubFieldset={true}>
        <div className={SUB_CONTAINER_SPACING_CLASSES}>
          <TextField
            id="vcard-street"
            name="street"
            label="Street"
            autoComplete="street-address"
            maxLength={100}
            placeholder="Street"
            value={data.street}
            onChange={(e) => edit({ street: e.target.value })}
            error={streetError}
          />
          <div className={GRID_TWO_COLUMNS_CLASSES}>
            <TextField
              id="vcard-city"
              name="city"
              label="City"
              autoComplete="address-level2"
              maxLength={100}
              placeholder="City"
              value={data.city}
              onChange={(e) => edit({ city: e.target.value })}
              error={cityError}
            />
            <TextField
              id="vcard-state"
              name="state"
              label="State or Province"
              autoComplete="address-level1"
              maxLength={100}
              placeholder="State or Province"
              value={data.state || ""}
              onChange={(e) => edit({ state: e.target.value })}
              error={stateError}
            />
            <TextField
              id="vcard-zip"
              name="zip"
              label="ZIP / Postal Code"
              autoComplete="postal-code"
              maxLength={20}
              placeholder="ZIP"
              value={data.zip}
              onChange={(e) => edit({ zip: e.target.value })}
              error={zipError}
            />
            <TextField
              id="vcard-country"
              name="country"
              label="Country"
              autoComplete="country-name"
              maxLength={100}
              placeholder="Country"
              value={data.country}
              onChange={(e) => edit({ country: e.target.value })}
              error={countryError}
            />
          </div>
        </div>
      </FormBlock>

      <TextAreaField
        id="vcard-note"
        name="note"
        label="Note"
        rows={3}
        maxLength={500}
        placeholder="e.g. Bio, office hours, or extra details"
        value={data.note || ""}
        onChange={(e) => edit({ note: e.target.value })}
        error={noteError}
        showCharCount
      />
    </FormBlock>
  );
};
