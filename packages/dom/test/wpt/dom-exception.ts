const DOM_CODES: Record<string, number> = {
  IndexSizeError: 1,
  HierarchyRequestError: 3,
  WrongDocumentError: 4,
  InvalidCharacterError: 5,
  NoModificationAllowedError: 7,
  NotFoundError: 8,
  NotSupportedError: 9,
  InUseAttributeError: 10,
  InvalidStateError: 11,
  SyntaxError: 12,
  InvalidModificationError: 13,
  NamespaceError: 14,
  InvalidAccessError: 15,
  TypeMismatchError: 17,
  SecurityError: 18,
  NetworkError: 19,
  AbortError: 20,
  URLMismatchError: 21,
  QuotaExceededError: 22,
  TimeoutError: 23,
  InvalidNodeTypeError: 24,
  DataCloneError: 25,
  EncodingError: 0,
  NotReadableError: 0,
  UnknownError: 0,
  ConstraintError: 0,
  DataError: 0,
  TransactionInactiveError: 0,
  ReadOnlyError: 0,
  VersionError: 0,
  OperationError: 0,
  NotAllowedError: 0,
};
const CODE_NAMES: Record<number, string> = {};
for (const [k, v] of Object.entries(DOM_CODES)) if (v !== 0 && !(v in CODE_NAMES)) CODE_NAMES[v] = k;
const LEGACY_CONSTANTS: Record<string, string> = {
  INDEX_SIZE_ERR: 'IndexSizeError',
  HIERARCHY_REQUEST_ERR: 'HierarchyRequestError',
  WRONG_DOCUMENT_ERR: 'WrongDocumentError',
  INVALID_CHARACTER_ERR: 'InvalidCharacterError',
  NO_MODIFICATION_ALLOWED_ERR: 'NoModificationAllowedError',
  NOT_FOUND_ERR: 'NotFoundError',
  NOT_SUPPORTED_ERR: 'NotSupportedError',
  INUSE_ATTRIBUTE_ERR: 'InUseAttributeError',
  INVALID_STATE_ERR: 'InvalidStateError',
  SYNTAX_ERR: 'SyntaxError',
  INVALID_MODIFICATION_ERR: 'InvalidModificationError',
  NAMESPACE_ERR: 'NamespaceError',
  INVALID_ACCESS_ERR: 'InvalidAccessError',
  INVALID_NODE_TYPE_ERR: 'InvalidNodeTypeError',
};

/** Return the reason a thrown value fails the WPT DOMException check, or null on success. */
export function domExceptionMismatch(error: unknown, type: string | number): string | null {
  if (!(error instanceof DOMException)) return 'not a DOMException';
  const name = typeof type === 'number' ? CODE_NAMES[type] : (LEGACY_CONSTANTS[type] ?? type);
  if (error.name !== name) return `expected ${name} but got ${error.name} (${error.message})`;
  const code = DOM_CODES[name] ?? 0;
  if (error.code !== code) return `code ${error.code} !== ${code}`;
  return null;
}
