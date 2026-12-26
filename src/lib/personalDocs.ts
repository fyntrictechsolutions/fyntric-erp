/**
 * The joining documents HR keeps for each person: one slot per document. The same slots appear on the candidate's
 * Final process tab and on the employee's Basic details, and both pages show the files uploaded on either one.
 * Files live in Firestore `files` with kind "doc:<key>" (see src/lib/files.ts).
 */
export interface DocSlot {
  key: string;
  label: string;
  /** Stored file kind, when it isn't "doc:<key>" (the signed offer letter keeps the kind it always had). */
  kind?: string;
}

/** In the order HR asked for; the first 15 are the main list, the rest are extras. */
export const DOC_SLOTS: DocSlot[] = [
  { key: "govtId", label: "Govt. photo ID card" },
  { key: "resume", label: "Resume" },
  { key: "sslc", label: "SSLC" },
  { key: "plusTwo", label: "Plus Two certificate" },
  { key: "graduation", label: "Graduation certificate" },
  { key: "postGraduation", label: "Post graduation certificate" },
  { key: "otherCert1", label: "Other certificate 1" },
  { key: "otherCert2", label: "Other certificate 2" },
  { key: "otherCert3", label: "Other certificate 3" },
  { key: "experience1", label: "Experience certificate 1" },
  { key: "experience2", label: "Experience certificate 2" },
  { key: "experience3", label: "Experience certificate 3" },
  { key: "experience4", label: "Experience certificate 4" },
  { key: "lastPayslip", label: "Last month payslip from last company" },
  { key: "signedOffer", label: "Signed offer letter", kind: "signedOffer" },
  { key: "relievingLetter", label: "Relieving letter from last company" },
  { key: "pan", label: "PAN card" },
  { key: "photo", label: "Passport-size photo" },
  { key: "addressProof", label: "Address proof" },
  { key: "bankProof", label: "Bank passbook / cancelled cheque" },
  { key: "otherDoc1", label: "Other document 1" },
  { key: "otherDoc2", label: "Other document 2" },
];

export const slotKind = (s: DocSlot) => s.kind ?? `doc:${s.key}`;
