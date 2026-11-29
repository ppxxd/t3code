/* oxlint-disable t3code/no-untranslated-copy -- Standalone AWP is Russian-only and does not mount the upstream GT provider. */
import type { PullRequest, ReviewReport } from "../domain";
import type { CodeReviewTool, RequestOptions } from "./contracts";

export class MockCodeReviewTool implements CodeReviewTool {
  async run(pr: PullRequest, options?: RequestOptions): Promise<ReviewReport> {
    options?.signal?.throwIfAborted();
    const file = pr.files[0]!;
    return {
      prId: pr.id,
      headSha: pr.headSha,
      generatedAt: new Date().toISOString(),
      source: "mock",
      what: `Изменение «${pr.title}» обновляет обработку данных в ${pr.repository}.`,
      why: "Сделать загрузку активности устойчивее и унифицировать данные для клиентов.",
      how: "Добавлены повторные запросы, нормализация ответа и тест успешного сценария. Нужны проверки ошибок и таймаутов.",
      blockers:
        pr.ci === "failed" ? ["CI не проходит. Нужен успешный прогон обязательных проверок."] : [],
      findings: [
        {
          id: `${pr.id}-f1`,
          severity: "warning",
          file: file.path,
          line: 19,
          title: "Ограничить повторы общим таймаутом",
          body: "Повторные запросы без общего дедлайна могут удерживать операцию слишком долго при недоступности сервиса.",
          suggestion:
            "Передайте AbortSignal и общий timeout; добавьте тест отмены при недоступном API.",
        },
        {
          id: `${pr.id}-f2`,
          severity: "suggestion",
          file: file.path,
          line: 20,
          title: "Проверить форму ответа до преобразования",
          body: "В демонстрационном диффе предполагается, что result.items всегда массив.",
          suggestion: "Проверьте ответ схемой и покройте тестом пустой или некорректный payload.",
        },
      ],
    };
  }
}
