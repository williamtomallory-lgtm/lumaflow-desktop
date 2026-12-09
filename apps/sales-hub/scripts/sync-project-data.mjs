import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const commit = "c2358f9f28921d8e31f41b724f61109f22514822";
const upstream = "https://github.com/williamtomallory-lgtm/lumaflow-sales-hub.git";
const cache = path.join(root, ".local-data", "catalog-cache");
const repo = process.env.LUMAFLOW_DATA_REPO || path.join(cache, commit + ".git");
const groups = ["src/data", "public/tianzhao-sprites"];
if (process.argv.includes("--knowledge")) groups.push("knowledge_base/tianzhao-products");

fs.mkdirSync(cache, { recursive: true });
function git(...args) {
  return execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", maxBuffer: 8 * 1024 * 1024 });
}
if (!process.env.LUMAFLOW_DATA_REPO && !fs.existsSync(repo)) {
  const incoming = fs.mkdtempSync(path.join(cache, "fetch-"));
  try {
    execFileSync("git", ["init", "--bare", "--quiet", incoming]);
    execFileSync("git", ["-C", incoming, "fetch", "--quiet", "--no-tags", "--depth=1", upstream, commit]);
    try { fs.renameSync(incoming, repo); }
    catch (error) {
      // Another build may have finished fetching this exact commit first.
      if (spawnSync("git", ["-C", repo, "cat-file", "-e", commit + "^{commit}"]).status !== 0) throw error;
    }
  } finally { fs.rmSync(incoming, { recursive: true, force: true }); }
}
const files = git("ls-tree", "-rz", commit, "--", ...groups).split("\0").filter(Boolean).map(row => {
  const [entry, name] = row.split("\t");
  const [mode, type, hash] = entry.split(" ");
  if (mode !== "100644" || type !== "blob" || !groups.some(group => name.startsWith(group + "/")) ||
      name.includes("\\") || name.split("/").some(part => !part || part === ".." || part === ".")) {
    throw new Error("Unexpected catalog entry: " + name);
  }
  return { name, hash };
});
function matches(file, hash) {
  const bytes = fs.readFileSync(file);
  return createHash("sha1").update("blob " + bytes.length + "\0").update(bytes).digest("hex") === hash;
}
const missing = [];
for (const file of files) {
  const to = path.join(root, file.name);
  if (!fs.existsSync(to)) missing.push(file);
  else if (!matches(to, file.hash)) throw new Error("Local data differs from the pinned version. Back up the file before restoring: " + to);
}
if (missing.length) {
  const stage = fs.mkdtempSync(path.join(cache, "restore-"));
  try {
    const archive = path.join(stage, "snapshot.tar");
    git("-c", "core.autocrlf=false", "archive", "--format=tar", "--output=" + archive, commit, "--", ...groups);
    execFileSync("tar", ["-xf", archive, "-C", stage]);
    for (const { name, hash } of missing) {
      const from = path.join(stage, name), to = path.join(root, name);
      if (!matches(from, hash)) throw new Error("Invalid snapshot file: " + name);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      try { fs.linkSync(from, to); }
      catch (error) { if (error.code !== "EEXIST" || !matches(to, hash)) throw error; }
    }
  } finally { fs.rmSync(stage, { recursive: true, force: true }); }
}
console.log("Catalog " + commit.slice(0, 12) + ": verified " + files.length + " files, restored " + missing.length + ".");
