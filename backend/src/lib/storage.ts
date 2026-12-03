// S3-backed file storage. Used for deposit proof screenshots and KYC documents.
// All files are private; access is via time-limited signed URLs.
import {
  S3Client,
  PutObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { config } from "../config/env";

function makeClient(): S3Client {
  return new S3Client({
    region: config.AWS_REGION,
    ...(config.AWS_ENDPOINT_URL
      ? { endpoint: config.AWS_ENDPOINT_URL, forcePathStyle: true }
      : {}),
    ...(config.AWS_ACCESS_KEY_ID && config.AWS_SECRET_ACCESS_KEY
      ? {
          credentials: {
            accessKeyId: config.AWS_ACCESS_KEY_ID,
            secretAccessKey: config.AWS_SECRET_ACCESS_KEY,
          },
        }
      : {}),
  });
}

let _client: S3Client | null = null;
function client(): S3Client {
  if (!_client) _client = makeClient();
  return _client;
}

function bucket(): string {
  if (!config.AWS_S3_BUCKET) throw new Error("AWS_S3_BUCKET is not configured");
  return config.AWS_S3_BUCKET;
}

export interface UploadResult {
  storedName: string;
  bucket: string;
  region: string;
}

export async function uploadToS3(
  buffer: Buffer,
  storedName: string,
  contentType: string
): Promise<UploadResult> {
  await client().send(
    new PutObjectCommand({
      Bucket: bucket(),
      Key: storedName,
      Body: buffer,
      ContentType: contentType,
      ServerSideEncryption: "AES256",
    })
  );
  return { storedName, bucket: bucket(), region: config.AWS_REGION };
}

export async function getSignedDownloadUrl(
  storedName: string,
  expiresInSeconds = 900
): Promise<string> {
  const command = new GetObjectCommand({ Bucket: bucket(), Key: storedName });
  return getSignedUrl(client(), command, { expiresIn: expiresInSeconds });
}

export async function deleteFromS3(storedName: string): Promise<void> {
  await client().send(new DeleteObjectCommand({ Bucket: bucket(), Key: storedName }));
}
