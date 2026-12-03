/**
 * S3 connectivity check — confirms the configured bucket/region/credentials
 * actually work before relying on image uploads.
 *
 *   npm run s3:check
 *
 * Does a real PutObject → HeadObject → DeleteObject round-trip against a
 * throwaway key (`__healthcheck/<ts>.txt`) and prints a clear ✅/❌.
 */
import {
  S3Client,
  PutObjectCommand,
  HeadObjectCommand,
  DeleteObjectCommand,
} from "@aws-sdk/client-s3";

async function main(): Promise<void> {
  const bucket = process.env.AWS_S3_BUCKET;
  const region = process.env.AWS_REGION ?? "ap-south-1";
  const hasKeys = !!process.env.AWS_ACCESS_KEY_ID && !!process.env.AWS_SECRET_ACCESS_KEY;

  if (!bucket) {
    console.error("❌  AWS_S3_BUCKET is not set in .env");
    process.exit(1);
  }
  if (!hasKeys) {
    console.error(
      "❌  AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY are not both set in .env — uploads will fail."
    );
    process.exit(1);
  }

  const client = new S3Client({
    region,
    credentials: {
      accessKeyId: process.env.AWS_ACCESS_KEY_ID!,
      secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY!,
    },
    ...(process.env.AWS_ENDPOINT_URL
      ? { endpoint: process.env.AWS_ENDPOINT_URL, forcePathStyle: true }
      : {}),
  });

  const key = `__healthcheck/${Date.now()}.txt`;
  console.log(`→  bucket=${bucket} region=${region}`);

  try {
    await client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: "ok",
        ContentType: "text/plain",
        ServerSideEncryption: "AES256", // same as lib/storage.ts — surfaces SSE-policy mismatches
      })
    );
    console.log("✅  PutObject ok");

    await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    console.log("✅  HeadObject ok");

    await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
    console.log("✅  DeleteObject ok");

    console.log("\n✅  S3 is correctly configured — image uploads will work.");
  } catch (err: unknown) {
    const e = err as { name?: string; message?: string };
    console.error(`\n❌  S3 check failed: ${e.name ?? "Error"} — ${e.message ?? err}`);
    console.error(
      "\nLikely cause by symptom:\n" +
        "  • PermanentRedirect / AuthorizationHeaderMalformed → wrong AWS_REGION for this bucket.\n" +
        "  • AccessDenied → IAM policy missing s3:PutObject/GetObject/DeleteObject on\n" +
        `      arn:aws:s3:::${bucket}/*,  OR a bucket policy that rejects AES256 (enforces SSE-KMS).\n` +
        "  • InvalidAccessKeyId / SignatureDoesNotMatch → wrong access key id / secret."
    );
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("s3-check failed:", err);
  process.exit(1);
});
