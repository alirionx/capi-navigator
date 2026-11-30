import { defineStore } from 'pinia';
import { ref } from 'vue';
import type {
  BlueprintParameters,
  ClusterBlueprint,
  ClusterSpec,
  ClusterSpecInput,
} from '@capi-navigator/shared';

/** What the blueprint editor holds while the wizard edits its base spec (FP40-F-02). */
export interface BlueprintEditorState {
  /** The saved blueprint being changed; null for a new one. */
  editing: ClusterBlueprint | null;
  name: string;
  displayName: string;
  description: string;
  connection: string | null;
  addressPoolText: string;
  base: ClusterSpec | null;
  parameters: BlueprintParameters | null;
}

/**
 * Hand-off between the cluster wizard and the blueprint editor (FP40-F-01, FP40-F-02). Kept in
 * memory only: after a page reload the wizard starts as a normal wizard and says so.
 */
export const useBlueprintHandoffStore = defineStore('blueprintHandoff', () => {
  /** Set when the editor opened the wizard; the wizard then edits a blueprint's base spec. */
  const editor = ref<BlueprintEditorState | null>(null);
  /** The spec the wizard hands to the editor, with the connection it was built for. */
  const result = ref<{ spec: ClusterSpecInput; connection: string } | null>(null);

  /** The editor opens the wizard for its base spec. */
  function toWizard(state: BlueprintEditorState): void {
    editor.value = state;
    result.value = null;
  }
  /** The wizard hands a spec to the editor ("Save as blueprint…"). */
  function toEditor(spec: ClusterSpecInput, connection: string): void {
    result.value = { spec: structuredClone(spec), connection };
  }
  /** The editor takes what is waiting for it, once. */
  function take(): {
    editor: BlueprintEditorState | null;
    result: { spec: ClusterSpecInput; connection: string } | null;
  } {
    const taken = { editor: editor.value, result: result.value };
    editor.value = null;
    result.value = null;
    return taken;
  }
  return { editor, result, toWizard, toEditor, take };
});
