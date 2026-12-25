export const registryUrl = (name: string, version: string) =>
  `https://registry.npmjs.org/${name}/-/${name.split("/").at(-1)}-${version}.tgz`;

/** What npm writes into the lockfile for a package from the registry. */
export const lockEntry = (name: string, version: string) => ({
  version,
  resolved: registryUrl(name, version),
  integrity: `sha512-${name}-${version}`,
});
