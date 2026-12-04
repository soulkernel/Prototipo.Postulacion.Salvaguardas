import type { SgasDocument } from "./sgas-experience";

export type SgasOperationStage = "saving" | "generating" | "complete";
export type SgasFailure = { error: string; reference?: string };

// Saving is a separate confirmed operation. A failed attachment must never be
// reported as a failed save, or make a retry overwrite a newer revision.
export async function completeSgasOperation(options: {
  waitForSave: () => Promise<void>;
  save: () => Promise<{ ok: true; revision: number } | ({ ok: false } & SgasFailure)>;
  attach: (revision: number) => Promise<{ document: SgasDocument } | SgasFailure>;
  matches: (document: SgasDocument) => boolean;
  saved: (revision: number) => void;
  progress: (stage: SgasOperationStage) => void;
}): Promise<{ document: SgasDocument } | (SgasFailure & { saved: boolean })> {
  let saved = false;
  options.progress("saving");
  try {
    await options.waitForSave();
    const result = await options.save();
    if (!result.ok) return { error: result.error, reference: result.reference, saved };
    if (!Number.isSafeInteger(result.revision) || result.revision < 0)
      return { error: "GLF_SAVE_UNCONFIRMED", saved };
    options.saved(result.revision);
    saved = true;
    options.progress("generating");
    const attachment = await options.attach(result.revision);
    if ("error" in attachment) return { ...attachment, saved };
    if (!options.matches(attachment.document))
      return { error: "GLF_SGAS_UNCONFIRMED", saved };
    options.progress("complete");
    return attachment;
  } catch {
    return { error: saved ? "GLF_SGAS_CONNECTION" : "GLF_SAVE_CONNECTION", saved };
  }
}

export function sgasOperationError(code: string, es: boolean): string | null {
  const messages: Record<string, [string, string]> = {
    GLF_SAVE_CONNECTION: ["No se pudo confirmar el guardado. Mantenga esta página abierta y reintente Guardar borrador.", "Saving could not be confirmed. Keep this page open and retry Save draft."],
    GLF_SAVE_UNCONFIRMED: ["El servidor no confirmó la versión guardada. Mantenga esta página abierta y reintente Guardar borrador.", "The server did not confirm the saved version. Keep this page open and retry Save draft."],
    GLF_SGAS_SESSION: ["Su sesión no está disponible. Inicie sesión en otra pestaña y luego reintente aquí, sin cerrar este formulario.", "Your session is unavailable. Sign in in another tab, then retry here without closing this form."],
    GLF_SGAS_FORBIDDEN: ["No se pudo autorizar la generación del anexo. Compruebe que inició sesión con la cuenta de esta postulación.", "The attachment could not be authorized. Check that you signed in with this application's account."],
    GLF_INVALID_SGAS: ["Experiencia SGAS contiene datos que el servidor no acepta. Revise las respuestas marcadas; si no hay ninguna, comunique la referencia del error al soporte.", "ESMS experience contains data the server cannot accept. Check highlighted answers; if none are highlighted, give support the error reference."],
    GLF_SGAS_PDF_FAILED: ["No se pudo crear el PDF de Experiencia SGAS. Reintente Finalizar y anexar.", "The ESMS experience PDF could not be created. Retry Complete and attach."],
    GLF_SGAS_UPLOAD_FAILED: ["El PDF se creó, pero no se pudo guardar el archivo. Reintente Finalizar y anexar.", "The PDF was created, but the file could not be stored. Retry Complete and attach."],
    GLF_SGAS_REGISTER_FAILED: ["No se pudo confirmar la incorporación del PDF a sus anexos. Reintente; el sistema comprobará el anexo existente para evitar duplicados.", "The PDF attachment could not be confirmed. Retry; the system will check the existing attachment to avoid duplicates."],
    GLF_SGAS_UNCONFIRMED: ["El anexo recibido no coincide con las respuestas o el idioma actuales. Reintente Actualizar anexo.", "The returned attachment does not match the current answers or language. Retry Update attachment."],
    GLF_SGAS_CONNECTION: ["Se interrumpió la confirmación del anexo. Reintente Finalizar y anexar para comprobar y completar la operación.", "Attachment confirmation was interrupted. Retry Complete and attach to check and finish the operation."],
    GLF_SGAS_GENERATION_FAILED: ["El servicio no pudo completar el anexo de Experiencia SGAS. Reintente Finalizar y anexar; si persiste, comunique la referencia del error al soporte.", "The service could not complete the ESMS experience attachment. Retry Complete and attach; if it persists, give support the error reference."],
  };
  return messages[code]?.[es ? 0 : 1] ?? null;
}
