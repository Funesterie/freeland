import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

export type Decoder = (input: string) => Promise<unknown> | unknown;

export type FreelandKind =
  | "text"
  | "json"
  | "binary"
  | "image"
  | "audio"
  | "executable"
  | "archive"
  | "path"
  | "url"
  | "secret"
  | "identifier"
  | "unknown";

export type FreelandPlatform = "windows" | "linux" | "mac" | "any";

export type FreelandRuntime =
  | "windows"
  | "linux"
  | "mac"
  | "docker"
  | "railway"
  | "local"
  | "browser"
  | "node"
  | "any";

export type FreelandState =
  | "raw"
  | "decoded"
  | "normalized"
  | "resolved"
  | "compatible"
  | "incompatible";

export interface FreelandValue {
  kind: FreelandKind;
  format?: string;
  platform?: FreelandPlatform;
  runtime?: FreelandRuntime;
  mime?: string;
  encoding?: string;
  value: unknown;
  raw?: string;
  source?: string;
  chain?: string[];
  state?: FreelandState;
  meta?: Record<string, unknown>;
}

export interface ParsedFreelandInput {
  raw: string;
  chain: string[];
  payload: string;
}

export interface FreelandResolveOptions {
  cwd?: string;
  runtime?: FreelandRuntime;
  platform?: FreelandPlatform;
  readFiles?: boolean;
  maxDepth?: number;
}

export interface FreelandManifest {
  kind?: FreelandKind;
  format?: string;
  platform?: FreelandPlatform;
  runtime?: FreelandRuntime;
  mime?: string;
  encoding?: string;
  source?: unknown;
  value?: unknown;
  variants?: Record<string, unknown>;
  state?: FreelandState;
  meta?: Record<string, unknown>;
}

interface InternalResolveOptions {
  cwd: string;
  runtime: FreelandRuntime;
  platform: FreelandPlatform;
  readFiles: boolean;
  maxDepth: number;
  depth: number;
}

export interface FreelandResolveContext {
  rawInput: string;
  token: string;
  chain: string[];
  options: InternalResolveOptions;
  resolve: (input: unknown, overrides?: Partial<FreelandResolveOptions>) => Promise<FreelandValue>;
}

export interface FreelandAdaptContext {
  runtime: FreelandRuntime;
  platform: FreelandPlatform;
  options: InternalResolveOptions;
}

export type FreelandFormatHandler =
  | ((current: FreelandValue, ctx: FreelandResolveContext) => Promise<FreelandValue>)
  | ((current: FreelandValue, ctx: FreelandResolveContext) => FreelandValue);

export type FreelandRuntimeAdapter =
  | ((value: FreelandValue, ctx: FreelandAdaptContext) => Promise<FreelandValue>)
  | ((value: FreelandValue, ctx: FreelandAdaptContext) => FreelandValue);

export interface FreelandCube {
  r: FreelandKind;
  g: string;
  b: FreelandRuntime;
  a: FreelandState;
}

const legacyRegistry = new Map<string, Decoder>();
const formatRegistry = new Map<string, FreelandFormatHandler>();
const adapterRegistry = new Map<FreelandRuntime, FreelandRuntimeAdapter>();

const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".svg"]);
const AUDIO_EXTENSIONS = new Set([".wav", ".mp3", ".ogg", ".m4a", ".flac", ".aac"]);
const ARCHIVE_EXTENSIONS = new Set([".zip", ".tar", ".gz", ".tgz", ".bz2", ".7z"]);
const EXECUTABLE_EXTENSIONS = new Set([".exe", ".dll", ".so", ".dylib", ".bin", ".appimage", ".bat", ".cmd", ".ps1", ".sh"]);
const MIME_BY_EXTENSION: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".bmp": "image/bmp",
  ".svg": "image/svg+xml",
  ".wav": "audio/wav",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".m4a": "audio/mp4",
  ".flac": "audio/flac",
  ".zip": "application/zip",
  ".tar": "application/x-tar",
  ".gz": "application/gzip",
  ".tgz": "application/gzip",
  ".7z": "application/x-7z-compressed",
  ".json": "application/json",
  ".txt": "text/plain"
};

function normalizeToken(token: string): string {
  return token.trim().replace(/:+$/, "").toLowerCase();
}

function normalizeLegacyPrefix(prefix: string): string {
  return normalizeToken(prefix);
}

function normalizeRuntime(runtime?: string): FreelandRuntime {
  const candidate = String(runtime || "").trim().toLowerCase();
  switch (candidate) {
    case "windows":
    case "linux":
    case "mac":
    case "docker":
    case "railway":
    case "local":
    case "browser":
    case "node":
    case "any":
      return candidate;
    default:
      return "node";
  }
}

function detectHostPlatform(): FreelandPlatform {
  switch (os.platform()) {
    case "win32":
      return "windows";
    case "darwin":
      return "mac";
    default:
      return "linux";
  }
}

function runtimeToPlatform(runtime: FreelandRuntime, fallback: FreelandPlatform): FreelandPlatform {
  switch (runtime) {
    case "windows":
      return "windows";
    case "linux":
    case "docker":
    case "railway":
      return "linux";
    case "mac":
      return "mac";
    case "browser":
    case "any":
      return "any";
    case "local":
    case "node":
    default:
      return fallback;
  }
}

function makeInternalOptions(options?: FreelandResolveOptions, depth = 0): InternalResolveOptions {
  const runtime = normalizeRuntime(options?.runtime);
  const platform = options?.platform || runtimeToPlatform(runtime, detectHostPlatform());
  return {
    cwd: path.resolve(options?.cwd || process.cwd()),
    runtime,
    platform,
    readFiles: options?.readFiles !== false,
    maxDepth: options?.maxDepth ?? 8,
    depth
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) && !Buffer.isBuffer(value);
}

function looksLikeUrl(value: string): boolean {
  return /^https?:\/\//i.test(value.trim());
}

function toStringValue(value: unknown): string {
  if (typeof value === "string") return value;
  if (Buffer.isBuffer(value)) return value.toString("utf8");
  if (value == null) return "";
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

function tryDecodeUtf8(buffer: Buffer): string | null {
  if (buffer.includes(0)) return null;
  const text = buffer.toString("utf8");
  return text.includes("\uFFFD") ? null : text;
}

function inferPlatformFromPath(filePath: string): FreelandPlatform {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".exe" || ext === ".dll" || ext === ".bat" || ext === ".cmd" || ext === ".ps1") return "windows";
  if (ext === ".dylib") return "mac";
  if (ext === ".so" || ext === ".sh" || ext === ".appimage") return "linux";
  return "any";
}

function getMimeForPath(filePath: string): string | undefined {
  return MIME_BY_EXTENSION[path.extname(filePath).toLowerCase()];
}

function buildValue(partial: Partial<FreelandValue> & Pick<FreelandValue, "kind" | "value">): FreelandValue {
  return {
    state: "normalized",
    ...partial
  };
}

function classifyBufferValue(
  buffer: Buffer,
  rawInput: string,
  current: FreelandValue,
  format: string,
  source?: string
): FreelandValue {
  const text = tryDecodeUtf8(buffer);
  if (text !== null) {
    return buildValue({
      kind: "text",
      format,
      encoding: "utf8",
      value: text,
      raw: rawInput,
      source,
      chain: current.chain,
      meta: { ...(current.meta || {}), byteLength: buffer.length }
    });
  }

  return buildValue({
    kind: "binary",
    format,
    encoding: "binary",
    value: buffer,
    raw: rawInput,
    source,
    chain: current.chain,
    meta: { ...(current.meta || {}), byteLength: buffer.length }
  });
}

function classifyPathValue(filePath: string, rawInput: string, current: FreelandValue): FreelandValue {
  const ext = path.extname(filePath).toLowerCase();
  if (IMAGE_EXTENSIONS.has(ext)) {
    return buildValue({
      kind: "image",
      format: ext.slice(1),
      mime: getMimeForPath(filePath),
      value: filePath,
      raw: rawInput,
      source: filePath,
      platform: "any",
      chain: current.chain
    });
  }
  if (AUDIO_EXTENSIONS.has(ext)) {
    return buildValue({
      kind: "audio",
      format: ext.slice(1),
      mime: getMimeForPath(filePath),
      value: filePath,
      raw: rawInput,
      source: filePath,
      platform: "any",
      chain: current.chain
    });
  }
  if (ARCHIVE_EXTENSIONS.has(ext)) {
    return buildValue({
      kind: "archive",
      format: ext.slice(1),
      mime: getMimeForPath(filePath),
      value: filePath,
      raw: rawInput,
      source: filePath,
      platform: "any",
      chain: current.chain
    });
  }
  if (EXECUTABLE_EXTENSIONS.has(ext)) {
    return buildValue({
      kind: "executable",
      format: "native-binary",
      value: filePath,
      raw: rawInput,
      source: filePath,
      platform: inferPlatformFromPath(filePath),
      chain: current.chain
    });
  }
  return buildValue({
    kind: "path",
    format: "path",
    value: filePath,
    raw: rawInput,
    source: filePath,
    platform: "any",
    chain: current.chain
  });
}

function normalizeResolvedValue(value: unknown, rawInput: string, current?: FreelandValue): FreelandValue {
  if (Buffer.isBuffer(value)) {
    return classifyBufferValue(value, rawInput, current || buildValue({ kind: "unknown", value }), "binary");
  }
  if (typeof value === "string") {
    return buildValue({
      kind: looksLikeUrl(value) ? "url" : "text",
      format: looksLikeUrl(value) ? "url" : "plain",
      encoding: "utf8",
      value,
      raw: rawInput,
      chain: current?.chain,
      source: current?.source,
      state: "resolved"
    });
  }
  if (isPlainObject(value) || Array.isArray(value)) {
    return buildValue({
      kind: "json",
      format: "json",
      value,
      raw: rawInput,
      chain: current?.chain,
      source: current?.source,
      state: "resolved"
    });
  }
  return buildValue({
    kind: "unknown",
    format: typeof value,
    value,
    raw: rawInput,
    chain: current?.chain,
    source: current?.source,
    state: "resolved"
  });
}

function parseVariantCandidate(manifest: Record<string, unknown>, ctx: FreelandResolveContext): unknown {
  const candidates = [
    ctx.options.runtime,
    ctx.options.platform,
    runtimeToPlatform(ctx.options.runtime, ctx.options.platform),
    "node",
    "local",
    "default",
    "any",
    "*"
  ];

  for (const key of candidates) {
    if (key in manifest) return manifest[key];
  }

  throw new Error(`No executable variant matches runtime=${ctx.options.runtime} platform=${ctx.options.platform}`);
}

function isFreelandManifest(value: unknown): value is FreelandManifest {
  return isPlainObject(value) && (
    "source" in value ||
    "value" in value ||
    "variants" in value ||
    "kind" in value ||
    "runtime" in value
  );
}

function ensureCompatible(value: FreelandValue, runtime: FreelandRuntime, platform: FreelandPlatform): FreelandValue {
  if (value.kind !== "executable") {
    return {
      ...value,
      runtime,
      platform: value.platform || platform,
      state: value.state === "incompatible" ? "incompatible" : "compatible",
      meta: { ...(value.meta || {}), targetRuntime: runtime, targetPlatform: platform }
    };
  }

  if (runtime === "browser") {
    return {
      ...value,
      runtime,
      state: "incompatible",
      meta: { ...(value.meta || {}), reason: "Executables cannot run inside the browser runtime." }
    };
  }

  if (value.platform && value.platform !== "any" && platform !== "any" && value.platform !== platform) {
    return {
      ...value,
      runtime,
      state: "incompatible",
      meta: {
        ...(value.meta || {}),
        reason: `Executable targets ${value.platform}, not ${platform}.`,
        targetRuntime: runtime,
        targetPlatform: platform
      }
    };
  }

  return {
    ...value,
    runtime,
    platform: value.platform || platform,
    state: "compatible",
    meta: { ...(value.meta || {}), targetRuntime: runtime, targetPlatform: platform }
  };
}

function createInitialValue(input: unknown, rawInput: string): FreelandValue {
  if (Buffer.isBuffer(input)) {
    return buildValue({
      kind: "binary",
      format: "buffer",
      encoding: "binary",
      value: input,
      raw: rawInput,
      state: "raw"
    });
  }
  if (typeof input === "string") {
    return buildValue({
      kind: looksLikeUrl(input) ? "url" : "text",
      format: looksLikeUrl(input) ? "url" : "plain",
      encoding: "utf8",
      value: input,
      raw: rawInput,
      state: "raw"
    });
  }
  if (isPlainObject(input) || Array.isArray(input)) {
    return buildValue({
      kind: "json",
      format: "json",
      value: input,
      raw: rawInput,
      state: "raw"
    });
  }
  return buildValue({
    kind: "unknown",
    format: typeof input,
    value: input,
    raw: rawInput,
    state: "raw"
  });
}

export function registerSystem(prefix: string, decoder: Decoder): void {
  legacyRegistry.set(normalizeLegacyPrefix(prefix), decoder);
}

export function registerFormat(prefix: string, handler: FreelandFormatHandler): void {
  formatRegistry.set(normalizeToken(prefix), handler);
}

export function registerAdapter(runtime: FreelandRuntime, adapter: FreelandRuntimeAdapter): void {
  adapterRegistry.set(runtime, adapter);
}

export function listFormats(): string[] {
  return [...formatRegistry.keys()].sort();
}

export function listAdapters(): FreelandRuntime[] {
  return [...adapterRegistry.keys()].sort();
}

export function parseFreelandInput(input: string): ParsedFreelandInput {
  let rest = input;
  const chain: string[] = [];

  while (true) {
    const index = rest.indexOf(":");
    if (index <= 0) break;
    const token = normalizeToken(rest.slice(0, index));
    if (!formatRegistry.has(token) && !legacyRegistry.has(token)) break;
    chain.push(token);
    rest = rest.slice(index + 1);
  }

  return {
    raw: input,
    chain,
    payload: rest
  };
}

export async function resolveFreelandValue(
  input: unknown,
  options?: FreelandResolveOptions
): Promise<FreelandValue> {
  const internal = makeInternalOptions(options, 0);
  return resolveFreelandValueInternal(input, internal);
}

async function resolveFreelandValueInternal(
  input: unknown,
  options: InternalResolveOptions
): Promise<FreelandValue> {
  if (options.depth > options.maxDepth) {
    throw new Error(`Freeland max depth exceeded (${options.maxDepth})`);
  }

  if (typeof input !== "string") {
    const adapted = normalizeResolvedValue(input, typeof input === "string" ? input : JSON.stringify(input));
    return adaptFreelandValue(adapted, options.runtime, {
      cwd: options.cwd,
      runtime: options.runtime,
      platform: options.platform,
      readFiles: options.readFiles,
      maxDepth: options.maxDepth
    });
  }

  const parsed = parseFreelandInput(input);
  let current = createInitialValue(parsed.payload, parsed.raw);
  current.chain = [...parsed.chain];

  const resolve = (nestedInput: unknown, overrides?: Partial<FreelandResolveOptions>) =>
    resolveFreelandValueInternal(nestedInput, {
      cwd: path.resolve(overrides?.cwd || options.cwd),
      runtime: normalizeRuntime(overrides?.runtime || options.runtime),
      platform:
        overrides?.platform ||
        runtimeToPlatform(normalizeRuntime(overrides?.runtime || options.runtime), options.platform),
      readFiles: overrides?.readFiles ?? options.readFiles,
      maxDepth: overrides?.maxDepth ?? options.maxDepth,
      depth: options.depth + 1
    });

  for (let index = parsed.chain.length - 1; index >= 0; index -= 1) {
    const token = parsed.chain[index];
    const handler = formatRegistry.get(token);

    if (handler) {
      current = await handler(current, {
        rawInput: parsed.raw,
        token,
        chain: parsed.chain,
        options,
        resolve
      });
      current.chain = [...parsed.chain];
      continue;
    }

    const legacy = legacyRegistry.get(token);
    if (legacy) {
      const legacyResult = await legacy(toStringValue(current.value));
      current = normalizeResolvedValue(legacyResult, parsed.raw, current);
      current.chain = [...parsed.chain];
      continue;
    }
  }

  return adaptFreelandValue(current, options.runtime, {
    cwd: options.cwd,
    runtime: options.runtime,
    platform: options.platform,
    readFiles: options.readFiles,
    maxDepth: options.maxDepth
  });
}

export async function adaptFreelandValue(
  value: FreelandValue,
  runtime: FreelandRuntime,
  options?: FreelandResolveOptions
): Promise<FreelandValue> {
  const internal = makeInternalOptions({ ...options, runtime }, 0);
  const adapter = adapterRegistry.get(internal.runtime);
  if (adapter) {
    return adapter(value, {
      runtime: internal.runtime,
      platform: runtimeToPlatform(internal.runtime, internal.platform),
      options: internal
    });
  }

  return ensureCompatible(value, internal.runtime, runtimeToPlatform(internal.runtime, internal.platform));
}

export function toFreelandCube(
  value: FreelandValue,
  runtime: FreelandRuntime = value.runtime || "node"
): FreelandCube {
  return {
    r: value.kind,
    g: value.format || "unknown",
    b: runtime,
    a: value.state || "resolved"
  };
}

export async function decodeSystemValue(
  raw: string,
  options?: FreelandResolveOptions
): Promise<unknown> {
  const resolved = await resolveFreelandValue(raw, options);
  return resolved.value;
}

export async function resolveFreelandManifest(
  manifest: FreelandManifest,
  options?: FreelandResolveOptions
): Promise<FreelandValue> {
  const internal = makeInternalOptions(options, 0);
  let candidate: unknown = manifest.value;

  if (manifest.variants && isPlainObject(manifest.variants)) {
    candidate = parseVariantCandidate(manifest.variants, {
      rawInput: JSON.stringify(manifest),
      token: "manifest",
      chain: ["manifest"],
      options: internal,
      resolve: (nestedInput, overrides) =>
        resolveFreelandValue(nestedInput, { ...options, ...overrides })
    });
  } else if (manifest.source !== undefined) {
    candidate = manifest.source;
  }

  const resolved = await resolveFreelandValue(candidate, {
    cwd: options?.cwd,
    runtime: manifest.runtime || options?.runtime,
    platform: manifest.platform || options?.platform,
    readFiles: options?.readFiles,
    maxDepth: options?.maxDepth
  });

  return {
    ...resolved,
    kind: manifest.kind || resolved.kind,
    format: manifest.format || resolved.format,
    mime: manifest.mime || resolved.mime,
    encoding: manifest.encoding || resolved.encoding,
    runtime: manifest.runtime || resolved.runtime,
    platform: manifest.platform || resolved.platform,
    state: manifest.state || resolved.state,
    meta: {
      ...(resolved.meta || {}),
      ...(manifest.meta || {})
    }
  };
}

function registerBuiltin(prefix: string, handler: FreelandFormatHandler, legacy?: Decoder): void {
  registerFormat(prefix, handler);
  if (legacy) {
    registerSystem(prefix, legacy);
  }
}

registerBuiltin(
  "text",
  (current, ctx) =>
    buildValue({
      kind: "text",
      format: "plain",
      encoding: "utf8",
      value: toStringValue(current.value),
      raw: ctx.rawInput,
      chain: current.chain,
      source: current.source,
      state: "decoded"
    }),
  (input) => input
);

registerBuiltin(
  "json",
  (current, ctx) => {
    const parsed = JSON.parse(toStringValue(current.value));
    return buildValue({
      kind: "json",
      format: "json",
      value: parsed,
      raw: ctx.rawInput,
      chain: current.chain,
      source: current.source,
      state: "decoded"
    });
  },
  (input) => JSON.parse(input)
);

registerBuiltin(
  "b64",
  (current, ctx) => {
    const buffer = Buffer.from(toStringValue(current.value), "base64");
    return classifyBufferValue(buffer, ctx.rawInput, current, "base64", current.source);
  },
  (input) => Buffer.from(input, "base64").toString("utf8")
);

registerBuiltin("base64", formatRegistry.get("b64") as FreelandFormatHandler, legacyRegistry.get("b64"));

registerBuiltin("hex", (current, ctx) => {
  const buffer = Buffer.from(toStringValue(current.value), "hex");
  return classifyBufferValue(buffer, ctx.rawInput, current, "hex", current.source);
});

registerBuiltin(
  "file",
  (current, ctx) => {
    const candidate = toStringValue(current.value);
    const absolutePath = path.isAbsolute(candidate) ? candidate : path.resolve(ctx.options.cwd, candidate);
    if (!fs.existsSync(absolutePath)) {
      throw new Error(`Freeland file not found: ${absolutePath}`);
    }

    const taggedPath = classifyPathValue(absolutePath, ctx.rawInput, current);
    if (!ctx.options.readFiles) {
      return taggedPath;
    }

    if (taggedPath.kind === "image" || taggedPath.kind === "audio" || taggedPath.kind === "archive" || taggedPath.kind === "executable") {
      return {
        ...taggedPath,
        meta: { ...(taggedPath.meta || {}), byteLength: fs.statSync(absolutePath).size }
      };
    }

    const buffer = fs.readFileSync(absolutePath);
    const ext = path.extname(absolutePath).toLowerCase();
    if (ext === ".json") {
      const parsed = JSON.parse(buffer.toString("utf8"));
      return buildValue({
        kind: "json",
        format: "json",
        value: parsed,
        raw: ctx.rawInput,
        source: absolutePath,
        chain: current.chain,
        state: "resolved",
        meta: { ...(current.meta || {}), path: absolutePath, byteLength: buffer.length }
      });
    }

    const inferred = classifyBufferValue(buffer, ctx.rawInput, current, "file", absolutePath);
    inferred.meta = { ...(inferred.meta || {}), path: absolutePath };
    return inferred;
  },
  (input) => {
    const absolutePath = path.resolve(input);
    return fs.readFileSync(absolutePath, "utf8");
  }
);

registerBuiltin("path", (current, ctx) => {
  const candidate = toStringValue(current.value);
  const absolutePath = path.isAbsolute(candidate) ? candidate : path.resolve(ctx.options.cwd, candidate);
  return classifyPathValue(absolutePath, ctx.rawInput, current);
});

registerBuiltin("url", (current, ctx) =>
  buildValue({
    kind: "url",
    format: "url",
    value: toStringValue(current.value),
    raw: ctx.rawInput,
    chain: current.chain,
    state: "resolved"
  })
);

registerBuiltin("secret", (current, ctx) =>
  buildValue({
    kind: "secret",
    format: current.format || "secret",
    value: toStringValue(current.value),
    raw: ctx.rawInput,
    chain: current.chain,
    state: "resolved"
  })
);

registerBuiltin("id", (current, ctx) =>
  buildValue({
    kind: "identifier",
    format: "id",
    value: toStringValue(current.value),
    raw: ctx.rawInput,
    chain: current.chain,
    state: "resolved"
  })
);

registerBuiltin("img", (current, ctx) => {
  if (typeof current.value === "string") {
    const maybePath = path.isAbsolute(current.value) ? current.value : path.resolve(ctx.options.cwd, current.value);
    if (fs.existsSync(maybePath)) {
      return {
        ...classifyPathValue(maybePath, ctx.rawInput, current),
        kind: "image"
      };
    }
  }

  return {
    ...current,
    kind: "image",
    format: current.format || "image",
    state: "normalized"
  };
});

registerBuiltin("image", formatRegistry.get("img") as FreelandFormatHandler);

registerBuiltin("audio", (current) => ({
  ...current,
  kind: "audio",
  format: current.format || "audio",
  state: "normalized"
}));

registerBuiltin("bin", (current, ctx) => {
  if (Buffer.isBuffer(current.value)) {
    return buildValue({
      kind: "binary",
      format: current.format || "binary",
      encoding: "binary",
      value: current.value,
      raw: ctx.rawInput,
      chain: current.chain,
      source: current.source,
      state: "resolved"
    });
  }

  return classifyBufferValue(Buffer.from(toStringValue(current.value), "utf8"), ctx.rawInput, current, "binary", current.source);
});

registerBuiltin("zip", (current, ctx) => {
  if (typeof current.value === "string") {
    const maybePath = path.isAbsolute(current.value) ? current.value : path.resolve(ctx.options.cwd, current.value);
    if (fs.existsSync(maybePath)) {
      return {
        ...classifyPathValue(maybePath, ctx.rawInput, current),
        kind: "archive",
        format: "zip",
        mime: "application/zip"
      };
    }
  }

  return {
    ...current,
    kind: "archive",
    format: "zip",
    mime: "application/zip",
    state: "normalized"
  };
});

registerBuiltin("tar", (current) => ({
  ...current,
  kind: "archive",
  format: "tar",
  mime: "application/x-tar",
  state: "normalized"
}));

registerBuiltin("archive", (current) => ({
  ...current,
  kind: "archive",
  format: current.format || "archive",
  state: "normalized"
}));

registerBuiltin("manifest", async (current, ctx) => {
  const manifest = typeof current.value === "string"
    ? JSON.parse(current.value)
    : current.value;

  if (!isFreelandManifest(manifest)) {
    throw new Error("Freeland manifest handler expects an object-like manifest payload");
  }

  const resolved = await resolveFreelandManifest(manifest, {
    cwd: ctx.options.cwd,
    runtime: ctx.options.runtime,
    platform: ctx.options.platform,
    readFiles: ctx.options.readFiles,
    maxDepth: ctx.options.maxDepth
  });

  return {
    ...resolved,
    raw: ctx.rawInput,
    chain: current.chain
  };
});

registerBuiltin(
  "exe",
  async (current, ctx) => {
    if (isPlainObject(current.value)) {
      const candidate = parseVariantCandidate(current.value, ctx);
      const resolved = await ctx.resolve(candidate);
      return {
        ...resolved,
        kind: "executable",
        format: resolved.format || "native-binary",
        platform: resolved.platform || runtimeToPlatform(ctx.options.runtime, ctx.options.platform),
        state: "resolved",
        meta: { ...(resolved.meta || {}), variant: true }
      };
    }

    if (typeof current.value === "string") {
      const candidate = path.isAbsolute(current.value) ? current.value : path.resolve(ctx.options.cwd, current.value);
      return buildValue({
        kind: "executable",
        format: "native-binary",
        value: candidate,
        raw: ctx.rawInput,
        source: candidate,
        chain: current.chain,
        platform: inferPlatformFromPath(candidate),
        state: "resolved"
      });
    }

    return {
      ...current,
      kind: "executable",
      format: current.format || "native-binary",
      platform: current.platform || runtimeToPlatform(ctx.options.runtime, ctx.options.platform),
      state: "resolved"
    };
  }
);

registerBuiltin(
  "nez",
  (current, ctx) =>
    buildValue({
      kind: "secret",
      format: "nez",
      value: `nez:${toStringValue(current.value)}`,
      raw: ctx.rawInput,
      chain: current.chain,
      state: "resolved",
      meta: { ...(current.meta || {}), decoder: "external" }
    }),
  (input) => `nez:${input}`
);

registerAdapter("browser", (value, ctx) => ensureCompatible(value, ctx.runtime, ctx.platform));
registerAdapter("railway", (value, ctx) => ensureCompatible(value, ctx.runtime, ctx.platform));
registerAdapter("docker", (value, ctx) => ensureCompatible(value, ctx.runtime, ctx.platform));
registerAdapter("windows", (value, ctx) => ensureCompatible(value, ctx.runtime, ctx.platform));
registerAdapter("linux", (value, ctx) => ensureCompatible(value, ctx.runtime, ctx.platform));
registerAdapter("mac", (value, ctx) => ensureCompatible(value, ctx.runtime, ctx.platform));
registerAdapter("node", (value, ctx) => ensureCompatible(value, ctx.runtime, ctx.platform));
registerAdapter("local", (value, ctx) => ensureCompatible(value, ctx.runtime, ctx.platform));
