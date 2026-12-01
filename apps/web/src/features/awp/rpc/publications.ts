import * as Schema from "effect/Schema";
import { ActionReceipt, PublicationPreview, type PublicationInput, type Settings } from "../domain";
import { AwpHttpClient } from "./localClient";
const decodePreview = Schema.decodeUnknownSync(PublicationPreview);
const decodeReceipt = Schema.decodeUnknownSync(ActionReceipt);
export interface PublicationTool {
  prepare(
    context: Settings,
    input: PublicationInput,
    signal?: AbortSignal,
  ): Promise<PublicationPreview>;
  confirm(token: string, signal?: AbortSignal): Promise<ActionReceipt>;
}
export class HttpPublicationTool implements PublicationTool {
  private readonly api: AwpHttpClient;
  constructor(fetcher?: typeof fetch) {
    this.api = new AwpHttpClient(fetcher);
  }
  async prepare(context: Settings, input: PublicationInput, signal?: AbortSignal) {
    return decodePreview(
      await this.api.call(
        "/api/awp/publications",
        { method: "prepare", context, input },
        signal,
        130_000,
      ),
    );
  }
  async confirm(token: string, signal?: AbortSignal) {
    return decodeReceipt(
      await this.api.call("/api/awp/publications", { method: "confirm", token }, signal, 130_000),
    );
  }
}
