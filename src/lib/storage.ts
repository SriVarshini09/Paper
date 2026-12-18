import { promises as fs } from "node:fs";
import path from "node:path";
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { env } from "@/lib/env";

/**
 * Object storage for binary assets (figures, uploaded PDFs) and compiled artifacts.
 * S3 / Cloudflare R2 / MinIO in production (STORAGE_DRIVER=s3), local filesystem in development.
 */
export interface StorageDriver {
  put(key: string, data: Uint8Array, contentType: string): Promise<void>;
  get(key: string): Promise<Uint8Array | null>;
  delete(key: string): Promise<void>;
}

function assertSafeKey(key: string) {
  if (!/^[A-Za-z0-9/_\-.()@+ ,=~[\]]+$/.test(key) || key.split("/").some((s) => s === ".." || s === "")) {
    throw new Error(`Unsafe storage key: ${key}`);
  }
}

class LocalStorage implements StorageDriver {
  constructor(private root: string) {}
  private resolve(key: string) {
    assertSafeKey(key);
    const full = path.resolve(this.root, key);
    if (!full.startsWith(path.resolve(this.root))) throw new Error("Storage key escapes root");
    return full;
  }
  async put(key: string, data: Uint8Array) {
    const file = this.resolve(key);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, data);
  }
  async get(key: string) {
    try {
      return new Uint8Array(await fs.readFile(this.resolve(key)));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw e;
    }
  }
  async delete(key: string) {
    await fs.rm(this.resolve(key), { force: true });
  }
}

class S3Storage implements StorageDriver {
  private client: S3Client;
  constructor(private bucket: string) {
    const cfg = env.s3;
    this.client = new S3Client({
      region: cfg.region,
      endpoint: cfg.endpoint,
      forcePathStyle: cfg.forcePathStyle,
      credentials:
        cfg.accessKeyId && cfg.secretAccessKey
          ? { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey }
          : undefined,
    });
  }
  async put(key: string, data: Uint8Array, contentType: string) {
    assertSafeKey(key);
    await this.client.send(new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: data, ContentType: contentType }));
  }
  async get(key: string) {
    assertSafeKey(key);
    try {
      const res = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
      if (!res.Body) return null;
      return new Uint8Array(await res.Body.transformToByteArray());
    } catch (e) {
      if ((e as { name?: string }).name === "NoSuchKey") return null;
      throw e;
    }
  }
  async delete(key: string) {
    assertSafeKey(key);
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }
}

let driver: StorageDriver | undefined;

export function storage(): StorageDriver {
  if (driver) return driver;
  if (env.storageDriver === "s3") {
    const bucket = env.s3.bucket;
    if (!bucket) throw new Error("STORAGE_DRIVER=s3 requires S3_BUCKET");
    driver = new S3Storage(bucket);
  } else {
    driver = new LocalStorage(path.resolve(/*turbopackIgnore: true*/ process.cwd(), env.localStorageDir));
  }
  return driver;
}

export function projectFileKey(projectId: string, filePath: string) {
  return `projects/${projectId}/files/${filePath}`;
}

export function buildKey(projectId: string, name: string) {
  return `projects/${projectId}/builds/${name}`;
}
