export class ImportCancelled extends Error {
  constructor(reason = "Import cancelled.") {
    super(reason);
    this.name = "ImportCancelled";
  }
}
