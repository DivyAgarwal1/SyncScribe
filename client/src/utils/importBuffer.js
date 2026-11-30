let pendingImport = null;

export function setPendingImport(data) {
  pendingImport = data;
}

export function consumePendingImport() {
  const data = pendingImport;
  pendingImport = null;
  return data;
}
