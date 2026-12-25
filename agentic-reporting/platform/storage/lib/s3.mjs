// S3 access to SeaweedFS: AWS signature v4, path-style addresses. Keys come from .env and never leave this process.
import { readFileSync } from "node:fs";
import { S3Client, PutObjectCommand, GetObjectCommand, HeadObjectCommand, DeleteObjectCommand, CreateBucketCommand, ListBucketsCommand, ListObjectsV2Command } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

export const env = { ...Object.fromEntries(readFileSync(new URL("../.env", import.meta.url), "utf8").split("\n").filter((l) => l.includes("=")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)])) };
export const REGION = "us-east-1";
const cache = {};
export const client = (who = "FILES") => (cache[who] ??= new S3Client({ endpoint: env.S3_ENDPOINT, region: REGION, forcePathStyle: true, requestChecksumCalculation: "WHEN_REQUIRED", responseChecksumValidation: "WHEN_REQUIRED",
  credentials: { accessKeyId: env[`S3_${who}_KEY`], secretAccessKey: env[`S3_${who}_SECRET`] } }));

export const put = (bucket, key, body, type = "application/octet-stream", meta) => client().send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: type, Metadata: meta }));
export const head = async (bucket, key) => { try { return await client().send(new HeadObjectCommand({ Bucket: bucket, Key: key })); } catch (e) { if (e.$metadata?.httpStatusCode === 404) return null; throw e; } };
export const getText = async (bucket, key) => (await client().send(new GetObjectCommand({ Bucket: bucket, Key: key }))).Body.transformToString();
export const remove = (bucket, key) => client().send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
export async function* list(bucket, prefix) {
  let token;
  do {
    const r = await client().send(new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix, ContinuationToken: token }));
    yield* r.Contents ?? [];
    token = r.NextContinuationToken;
  } while (token);
}
export async function makeBuckets() {
  const c = client("SETUP"), have = new Set((await c.send(new ListBucketsCommand({}))).Buckets?.map((b) => b.Name));
  for (const Bucket of ["reports", "datasets"]) if (!have.has(Bucket)) await c.send(new CreateBucketCommand({ Bucket }));
}
const safeName = (s) => s.replace(/[^\w.-]+/g, "-").slice(-120);
/** One object, one method, a few minutes. The file name shown to the reader is part of the signature. */
export const signGet = (bucket, key, seconds, name) => getSignedUrl(client(), new GetObjectCommand({ Bucket: bucket, Key: key, ResponseContentDisposition: name ? `attachment; filename="${safeName(name)}"` : undefined }), { expiresIn: seconds });
/** The exact size is signed, so the link can't be used to send a bigger file. */
export const signPut = (bucket, key, seconds, size) => getSignedUrl(client(), new PutObjectCommand({ Bucket: bucket, Key: key, ContentLength: size }), { expiresIn: seconds, signableHeaders: new Set(["host", "content-length"]) });
