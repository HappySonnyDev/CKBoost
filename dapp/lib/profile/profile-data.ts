import { ccc } from "@ckb-ccc/connector-react";
import { isProfileAvatar } from "./avatar";

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export const PROFILE_DATA_KIND = {
  DISPLAY_NAME: "display_name",
} as const;

export type ProfileDataKind =
  (typeof PROFILE_DATA_KIND)[keyof typeof PROFILE_DATA_KIND];

export interface ProfileDataRecord<T = unknown> {
  kind: ProfileDataKind | string;
  version: number;
  createdAt: number;
  payload: T;
}

export interface DisplayNamePayload {
  value: string;
  avatar?: string;
}

export type ProfileDataBytes = ccc.BytesLike;

const encodeRecord = (record: ProfileDataRecord): string => {
  const json = JSON.stringify(record);
  const bytes = textEncoder.encode(json);
  return ccc.hexFrom(bytes);
};

const decodeRecord = (entry: ProfileDataBytes): ProfileDataRecord | null => {
  try {
    const bytes = ccc.bytesFrom(entry);
    const json = textDecoder.decode(bytes);
    const parsed = JSON.parse(json);
    if (
      !parsed ||
      typeof parsed !== "object" ||
      typeof (parsed as { kind?: unknown }).kind !== "string"
    ) {
      return null;
    }
    return parsed as ProfileDataRecord;
  } catch {
    return null;
  }
};

export const createDisplayNameRecord = (name: string, avatar?: string): string => {
  if (avatar !== undefined && !isProfileAvatar(avatar)) throw new Error("Invalid avatar reference.");
  return encodeRecord({
    kind: PROFILE_DATA_KIND.DISPLAY_NAME,
    version: 1,
    createdAt: Date.now(),
    payload: { value: name, avatar },
  });
};

/** Legacy name-only edits leave the last explicitly chosen portrait intact. */
export function getLatestProfileAvatar(records: ProfileDataBytes[] | undefined): string | null {
  let latest = -Infinity;
  let avatar: string | null = null;
  for (const record of decodeProfileRecords(records)) {
    const data = record.payload as Partial<DisplayNamePayload> | null;
    if (record.kind === PROFILE_DATA_KIND.DISPLAY_NAME && record.version === 1 &&
        Number.isSafeInteger(record.createdAt) && record.createdAt >= latest &&
        typeof data?.value === "string" && isProfileAvatar(data.avatar)) {
      latest = record.createdAt;
      avatar = data.avatar;
    }
  }
  return avatar;
}

export const appendProfileRecord = (
  records: ProfileDataBytes[] = [],
  newRecord: ProfileDataRecord
): ProfileDataBytes[] => [...records, encodeRecord(newRecord)];

export const decodeProfileRecords = (
  records: ProfileDataBytes[] | undefined
): ProfileDataRecord[] => {
  if (!records?.length) {
    return [];
  }
  return records
    .map((entry) => decodeRecord(entry))
    .filter((record): record is ProfileDataRecord => Boolean(record));
};

export const getLatestDisplayName = (
  records: ProfileDataBytes[] | undefined
): string | null => {
  const decoded = decodeProfileRecords(records).filter(
    (record): record is ProfileDataRecord<DisplayNamePayload> =>
      record.kind === PROFILE_DATA_KIND.DISPLAY_NAME &&
      typeof record.payload === "object" &&
      record.payload !== null &&
      typeof (record.payload as DisplayNamePayload).value === "string"
  );

  if (!decoded.length) {
    return null;
  }

  const latest = decoded.reduce((latestRecord, current) => {
    if (!latestRecord) return current;
    return current.createdAt >= latestRecord.createdAt
      ? current
      : latestRecord;
  });

  return latest.payload.value;
};
