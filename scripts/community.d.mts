export type InstalledSkill={name:string;version:string;path:string;digest:string};
/** Verifies a downloaded package (digest and file hashes) and installs it under `destination/<name>`; never overwrites. */
export function install(bundle:unknown,destination:string):InstalledSkill;
export function verifyPackage(value:unknown,options?:{requireDigest?:boolean}):{schemaVersion:1;manifest:Record<string,unknown>;files:unknown[];digest:string};
