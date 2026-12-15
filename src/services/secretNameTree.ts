import type { SecretSummary } from "@/types/domain";

type SecretNameNode = {
  count: number;
  children: Map<string, SecretNameNode>;
  secret?: SecretSummary;
};

export type SecretTreeRow = {
  label: string;
  depth: number;
} & ({ secret: SecretSummary } | { prefix: string; count: number });

export function buildSecretTreeRows(secrets: SecretSummary[]): SecretTreeRow[] {
  const root: SecretNameNode = { count: 0, children: new Map() };

  for (const secret of secrets) {
    let node = root;
    // Keep the original separators so compressed labels match the secret name.
    for (const part of secret.name.match(/^[^/-]+|[/-][^/-]*/g) ?? []) {
      let child = node.children.get(part);
      if (!child) {
        child = { count: 0, children: new Map() };
        node.children.set(part, child);
      }
      node = child;
      node.count++;
    }
    node.secret = secret;
  }

  const rows: SecretTreeRow[] = [];

  function visitChildren(parent: SecretNameNode, prefix: string, depth: number) {
    for (const [part, child] of parent.children) {
      let node = child;
      let suffix = part;

      while (!node.secret && node.children.size === 1) {
        const [nextPart, nextNode] = node.children.entries().next().value!;
        suffix += nextPart;
        node = nextNode;
      }

      const path = prefix + suffix;
      const separator = part[0];
      const otherSeparator = separator === "-" ? "/" : "-";
      const sharedLabel = parent.children.has(otherSeparator + part.slice(1));
      const label = depth > 0 && suffix.length > 1 && !sharedLabel ? suffix.slice(1) : suffix;

      if (node.children.size === 0 && node.secret) {
        rows.push({ label, depth, secret: node.secret });
        continue;
      }

      rows.push({ label, depth, prefix: path, count: node.count });
      if (node.secret) {
        rows.push({ label: node.secret.name, depth: depth + 1, secret: node.secret });
      }
      visitChildren(node, path, depth + 1);
    }
  }

  visitChildren(root, "", 0);
  return rows;
}
