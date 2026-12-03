// Parameterized SQL only.
import { queryOne } from "../db/query";
import type { TxClient } from "../db/tx";

export interface UploadedFileRow {
  id: string;
  owner_id: string;
  kind: "deposit_proof" | "kyc" | "other";
  stored_name: string;
  original_name: string;
  mime: string;
  byte_size: number;
  sha256: string;
  width: number | null;
  height: number | null;
  created_at: string;
}

export interface InsertUploadedFileInput {
  ownerId: string;
  kind: "deposit_proof" | "kyc" | "other";
  storedName: string;
  originalName: string;
  mime: string;
  byteSize: number;
  sha256: string;
  width: number | null;
  height: number | null;
}

export async function insertUploadedFile(
  client: TxClient,
  input: InsertUploadedFileInput
): Promise<UploadedFileRow> {
  const row = await client.queryOne<UploadedFileRow>(
    `INSERT INTO uploaded_files
       (owner_id, kind, stored_name, original_name, mime, byte_size, sha256, width, height)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     RETURNING *`,
    [
      input.ownerId,
      input.kind,
      input.storedName,
      input.originalName,
      input.mime,
      input.byteSize,
      input.sha256,
      input.width,
      input.height,
    ]
  );
  if (!row) throw new Error("insertUploadedFile: no row returned");
  return row;
}

export async function findFileById(id: string): Promise<UploadedFileRow | null> {
  return queryOne<UploadedFileRow>(`SELECT * FROM uploaded_files WHERE id = $1`, [id]);
}
