export class ModelProxyError extends Error {
  constructor(code, status = 400, details) {
    super(code);
    this.name = "ModelProxyError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}
