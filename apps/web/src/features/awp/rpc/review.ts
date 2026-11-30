import * as Schema from "effect/Schema";
import { ReviewReport, ProviderError, type PullRequest, type Settings } from "../domain";
import type { CodeReviewTool, RequestOptions } from "../providers/contracts";
import { AwpHttpClient } from "./localClient";
const decode = Schema.decodeUnknownSync(ReviewReport);
export class HttpCodeReviewTool implements CodeReviewTool {
  private readonly api: AwpHttpClient;
  constructor(
    private readonly settings: Settings,
    fetcher?: typeof fetch,
  ) {
    this.api = new AwpHttpClient(fetcher);
  }
  async run(pr: PullRequest, options?: RequestOptions) {
    const report = decode(
      await this.api.call(
        "/api/awp/review",
        {
          context: this.settings,
          input: {
            prId: pr.id,
            repositoryUrl: pr.repositoryUrl,
            number: pr.number,
            headSha: pr.headSha,
          },
        },
        options?.signal,
        660_000,
      ),
    );
    if (
      report.source !== "google" ||
      report.prId !== pr.id ||
      report.headSha !== pr.headSha ||
      !report.reportId ||
      report.complete === undefined
    )
      throw new ProviderError({
        code: "INVALID_RESPONSE",
        message: "Результат Google Review не соответствует версии PR.",
      });
    return report;
  }
}
