import { MessageProcessor } from "@a2ui/web_core";
import { basicCatalog } from "@a2ui/web_core/catalogs/basic/v1";
import { STRICT_VALIDATION } from "@a2ui/web_core/validation";

// A2UI 1.0: the agent describes a surface as a flat list of components from a
// catalog the client already knows, plus a data model the components bind to.
// Nothing here is executable; the browser decides how each component looks.

export const CATALOG_ID = basicCatalog.id;

/** One A2UI server-to-client message. */
export type A2uiMessage = Record<string, unknown>;

export interface UiSpec {
  components: Array<Record<string, unknown>>;
  dataModel?: Record<string, unknown>;
}

/**
 * Tracks the surfaces of one conversation on the server, so that every UI the
 * agent proposes is validated against the catalog before it reaches a browser.
 */
export class SurfaceStore {
  // Strict: unknown components or properties, dangling child ids and a
  // missing root are all errors, so they go back to the agent, not the browser.
  private processor = new MessageProcessor([basicCatalog], undefined, { validationConfig: STRICT_VALIDATION });
  private count = 0;

  /**
   * Validate a UI spec. On success returns the A2UI messages that create the
   * surface; on failure returns the errors so the agent can correct itself.
   */
  create(spec: UiSpec): { ok: true; surfaceId: string; messages: A2uiMessage[] } | { ok: false; errors: string[] } {
    if (!Array.isArray(spec.components) || spec.components.length === 0) {
      return { ok: false, errors: ["components must be a non-empty array"] };
    }
    if (!spec.components.some((c) => c.id === "root")) {
      return { ok: false, errors: ['one component must have the id "root"'] };
    }
    const surfaceId = `ui-${this.count + 1}`;
    const messages: A2uiMessage[] = [
      {
        version: "1.0",
        createSurface: {
          surfaceId,
          catalogId: CATALOG_ID,
          components: spec.components,
          dataModel: spec.dataModel ?? {},
        },
      },
    ];
    let errors: string[];
    try {
      errors = this.processor.processMessagesWithErrors(messages).map(describeError);
    } catch (err) {
      errors = [err instanceof Error ? err.message : String(err)];
    }
    if (errors.length > 0) {
      // Leave no half-built surface behind for the next attempt.
      if (this.processor.getSurface(surfaceId)) {
        this.processor.processMessagesWithErrors([{ version: "1.0", deleteSurface: { surfaceId } }]);
      }
      return { ok: false, errors };
    }
    this.count += 1;
    return { ok: true, surfaceId, messages };
  }
}

function describeError(e: unknown): string {
  const err = (e as { error?: Record<string, unknown> }).error ?? (e as Record<string, unknown>);
  const parts = [err.code, err.path, err.message].filter((p) => typeof p === "string" && p);
  return parts.length ? parts.join(" — ") : JSON.stringify(e);
}

/** The catalog reference that goes into the agent's system prompt. */
export function catalogReference(): string {
  const doc = basicCatalog.toJson() as Record<string, unknown>;
  const schema = basicCatalog.validationSchema as { $defs?: Record<string, unknown> };
  const { theme, anyComponent, anyFunction, ...defs } = schema.$defs ?? {};
  void theme, anyComponent, anyFunction;
  return [
    "## Components",
    JSON.stringify(doc.components),
    "## Functions (use with {\"@call\": name, \"args\": {...}})",
    JSON.stringify(doc.functions),
    "## Shared types",
    JSON.stringify(defs),
    "## Catalog notes",
    String(doc.instructions ?? ""),
  ].join("\n\n");
}
