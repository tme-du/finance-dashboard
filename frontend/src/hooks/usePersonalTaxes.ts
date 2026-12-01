import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  getPersonalTaxes,
  updateTaxYear,
  addTaxPayment,
  deleteTaxPayment,
  toggleTaxChecklist,
  uploadTaxDocument,
  assignTaxUpload,
} from "../services/api";

const KEY = ["personal-taxes"];

export function usePersonalTaxes() {
  return useQuery({
    queryKey: KEY,
    queryFn: getPersonalTaxes,
    staleTime: 30 * 1000,
    // Poll while the agent is still reading an uploaded document.
    refetchInterval: (query) =>
      query.state.data?.uploads.some((u) => u.status === "queued" || u.status === "reading") ? 3000 : false,
  });
}

/** Wrap a write so the page refreshes afterwards. */
function useTaxMutation<T>(fn: (vars: T) => Promise<unknown>) {
  const queryClient = useQueryClient();
  return useMutation({ mutationFn: fn, onSettled: () => queryClient.invalidateQueries({ queryKey: KEY }) });
}

export const useUpdateTaxYear = () =>
  useTaxMutation(({ year, ...body }: { year: number } & Parameters<typeof updateTaxYear>[1]) => updateTaxYear(year, body));

export const useAddTaxPayment = () =>
  useTaxMutation(({ year, ...body }: { year: number; date: string; amount: number; note: string }) => addTaxPayment(year, body));

export const useDeleteTaxPayment = () =>
  useTaxMutation(({ year, id }: { year: number; id: string }) => deleteTaxPayment(year, id));

export const useToggleTaxChecklist = () =>
  useTaxMutation(({ year, id }: { year: number; id: string }) => toggleTaxChecklist(year, id));

export const useUploadTaxDocuments = () =>
  useTaxMutation(async (files: File[]) => {
    for (const file of files) await uploadTaxDocument(file);
  });

export const useAssignTaxUpload = () =>
  useTaxMutation(({ id, year, label }: { id: string; year: number; label: string }) => assignTaxUpload(id, year, label));
