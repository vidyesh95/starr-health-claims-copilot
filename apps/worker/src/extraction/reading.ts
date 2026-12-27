import { categorise } from "./categorize.ts";
import type { RawPage } from "./page-schema.ts";
import type { PageReading, Printed, ReadFields, ReadLine, RoomHeader } from "./types.ts";

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

function iso(year: number, month: number, day: number): string | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return date.toISOString().slice(0, 10);
}

/** Every date printed in the text, reading numeric dates as day/month/year. */
export function datesIn(text: string): (string | null)[] {
  const found: (string | null)[] = [];
  const pattern =
    /\b(\d{4})-(\d{1,2})-(\d{1,2})\b|\b(\d{1,2})([./-])(\d{1,2})\5(\d{4}|\d{2})\b|\b(\d{1,2})(?:st|nd|rd|th)?[\s-]+([a-z]{3,9})\.?,?[\s-]+(\d{4}|\d{2})\b/gi;
  for (const m of text.matchAll(pattern)) {
    const year = (y: string) => (y.length === 2 ? 2000 + Number(y) : Number(y));
    if (m[1]) found.push(iso(Number(m[1]), Number(m[2]), Number(m[3])));
    else if (m[4]) found.push(iso(year(m[7]!), Number(m[6]), Number(m[4])));
    else {
      const month = MONTHS.indexOf(m[9]!.slice(0, 3).toLowerCase()) + 1;
      if (month) found.push(iso(year(m[10]!), month, Number(m[8])));
    }
  }
  return found;
}

/** The quote wins when it holds exactly one date, so DD/MM never depends on the model. */
function toDate(field: RawPage["admission_date"]): Printed<string> | undefined {
  if (!field) return undefined;
  const quoted = datesIn(field.quote);
  const value = quoted.length === 1 ? quoted[0] : datesIn(field.value)[0];
  return value ? { ...field, value } : undefined;
}

const text = (field: RawPage["patient_name"]): Printed<string> | undefined => {
  const value = field?.value.replace(/\s+/g, " ").trim();
  return field && value ? { ...field, value } : undefined;
};

const number = (field: RawPage["stated_total"]): Printed<number> | undefined =>
  field && Number.isFinite(field.value) && field.value >= 0 ? field : undefined;

const personName = (field: RawPage["patient_name"]) => {
  const named = text(field);
  if (!named) return undefined;
  const value = named.value.replace(/^((mr|mrs|ms|miss|master|smt|shri|sri|kum|dr)\b\.?\s*)+/i, "");
  return value ? { ...named, value } : undefined;
};

/** The condition without a trailing ICD-10 code; the quote keeps it. */
const condition = (field: RawPage["diagnosis"]) => {
  const named = text(field);
  if (!named) return undefined;
  const value = named.value.replace(/\s*[([]\s*(icd[\s-]*(10)?\s*(code)?\s*[:-]?\s*)?[A-TV-Z]\d{2}(\.\d{1,4})?\s*[)\]]\s*$/i, "");
  return value ? { ...named, value } : undefined;
};

const SUMMARY_ROW = /^(grand\s+|sub[\s-]?|net\s+)?total\b|^(net|amount) (payable|amount)|carried forward|brought forward|^balance|^advance|amount paid/i;

function roomHeader(raw: RawPage): RoomHeader | null {
  const header = raw.room_header ?? "";
  const rate = /(?:@|rs\.?|inr|₹)\s*(?:rs\.?|inr|₹)?\s*(\d[\d,]*(?:\.\d+)?)/i.exec(header)?.[1];
  const days = /[x×*]\s*(\d+)\b|\b(\d+)\s*days?\b/i.exec(header);
  const room: RoomHeader = {
    icu: /\bi\.?c\.?u\b|\biccu\b|intensive care/i.test(header),
    rate: raw.room_rate_per_day ?? (rate ? Number(rate.replace(/,/g, "")) : null),
    days: raw.room_days ?? (days ? Number(days[1] ?? days[2]) : null),
  };
  return room.icu || room.rate !== null || room.days !== null ? room : null;
}

export function toReading(raw: RawPage): PageReading {
  const fields: ReadFields = {
    patientName: personName(raw.patient_name),
    patientAge: number(raw.patient_age),
    policyNumber: text(raw.policy_number),
    hospitalName: text(raw.hospital_name),
    billNumber: text(raw.bill_number),
    billDate: toDate(raw.bill_date),
    admissionDate: toDate(raw.admission_date),
    dischargeDate: toDate(raw.discharge_date),
    diagnosis: condition(raw.diagnosis),
    procedureName: text(raw.procedure_name),
    // The words themselves must be in the quote.
    dayCare:
      raw.day_care && /day[\s-]*care/i.test(`${raw.day_care.quote} ${raw.day_care.translation ?? ""}`)
        ? { ...raw.day_care, value: true }
        : undefined,
    statedTotal: raw.page_type === "bill" ? number(raw.stated_total) : undefined,
  };

  const lines: ReadLine[] =
    raw.page_type === "bill"
      ? raw.line_items
          .filter((line) => Number.isFinite(line.amount) && !SUMMARY_ROW.test(line.description.trim()))
          .map((line) => ({ ...line, category: categorise(line.description, line.category) }))
      : [];

  return {
    pageType: raw.page_type,
    printedPageNumber: raw.printed_page_number,
    room: raw.page_type === "bill" ? roomHeader(raw) : null,
    fields,
    lines,
  };
}
