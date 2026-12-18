import React, { useState } from "react";
import { QRType } from "@/packages/core/types";
import type { EmailData } from "@/packages/qr-payload/core";
import { TextField, TextAreaField } from "../ui/FormFields";
import { CONTAINER_SPACING_CLASSES } from "../ui/styles";
import { EmailContract, emailListError } from "@/packages/qr-payload/email";
import type { InputRuntime } from "./inputRuntimes";

/** Refuses a malformed recipient list once the form holds anything. */
const validateEmail = (message: EmailData): string | null => {
  const hasContent = [message.email, message.cc, message.bcc, message.subject, message.body].some((f) => f?.trim());
  if (!hasContent) return null;
  return emailListError(message.email, { required: true }) ?? emailListError(message.cc) ?? emailListError(message.bcc) ?? null;
};

/** Payload contract and form validator co-located with the Email input chunk. */
export const emailInputRuntime: InputRuntime<typeof QRType.EMAIL> = {
  type: QRType.EMAIL,
  contract: EmailContract,
  validate: validateEmail,
};

interface EmailInputProps {
  data: EmailData;
  onChange: (updates: Partial<EmailData>) => void;
}

export const EmailInput: React.FC<EmailInputProps> = ({ data, onChange }) => {
  const [emailBlurred, setEmailBlurred] = useState(false);
  const [ccBlurred, setCcBlurred] = useState(false);
  const [bccBlurred, setBccBlurred] = useState(false);

  const hasOtherContent = Boolean(
    data.cc?.trim() || data.bcc?.trim() || data.subject?.trim() || data.body?.trim()
  );

  const emailError = emailBlurred
    ? (emailListError(data.email, { required: hasOtherContent }) ?? undefined)
    : undefined;
  const ccError = ccBlurred ? (emailListError(data.cc) ?? undefined) : undefined;
  const bccError = bccBlurred ? (emailListError(data.bcc) ?? undefined) : undefined;

  return (
    <div className={CONTAINER_SPACING_CLASSES}>
      <TextField
        id="email-address"
        name="email"
        label="Email Address"
        autoComplete="email"
        type="email"
        multiple
        placeholder="name@example.com"
        maxLength={1024}
        value={data.email}
        onChange={(e) => onChange({ email: e.target.value })}
        onBlur={() => setEmailBlurred(true)}
        error={emailError}
      />
      <TextField
        id="email-cc"
        name="cc"
        label="CC"
        type="email"
        multiple
        placeholder="cc@example.com"
        maxLength={1024}
        value={data.cc || ""}
        onChange={(e) => onChange({ cc: e.target.value })}
        onBlur={() => setCcBlurred(true)}
        error={ccError}
      />
      <TextField
        id="email-bcc"
        name="bcc"
        label="BCC"
        type="email"
        multiple
        placeholder="bcc@example.com"
        maxLength={1024}
        value={data.bcc || ""}
        onChange={(e) => onChange({ bcc: e.target.value })}
        onBlur={() => setBccBlurred(true)}
        error={bccError}
      />
      <TextField
        id="email-subject"
        label="Subject"
        type="text"
        placeholder="e.g. Invitation"
        maxLength={200}
        value={data.subject}
        onChange={(e) => onChange({ subject: e.target.value })}
        showCharCount
      />
      <TextAreaField
        id="email-body"
        label="Body"
        rows={3}
        placeholder="Write your message here…"
        maxLength={2000}
        value={data.body}
        onChange={(e) => onChange({ body: e.target.value })}
        showCharCount
      />
    </div>
  );
};
