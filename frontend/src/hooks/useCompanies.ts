import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  getCompanyRegister,
  toggleCompanyItem,
  uploadCompanyDocument,
  assignCompanyUpload,
  getCompanyTaxes,
  setCompanyTaxRate,
  setAccountCompany,
} from "../services/api";

const KEY = ["companies", "register"];

export function useCompanyRegister() {
  return useQuery({
    queryKey: KEY,
    queryFn: getCompanyRegister,
    staleTime: 30 * 1000,
    // Poll while the agent is still reading an uploaded document.
    refetchInterval: (query) =>
      query.state.data?.uploads.some((u) => u.status === "queued" || u.status === "reading") ? 3000 : false,
  });
}

export function useToggleCompanyItem() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ kind, id }: { kind: "actions" | "deadlines"; id: string }) => toggleCompanyItem(kind, id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: KEY }),
  });
}

export function useUploadCompanyDocuments() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (files: File[]) => {
      for (const file of files) await uploadCompanyDocument(file);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: KEY }),
  });
}

export function useAssignCompanyUpload() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, entityId, label }: { id: string; entityId: string; label: string }) =>
      assignCompanyUpload(id, entityId, label),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: KEY }),
  });
}

const TAX_KEY = ["companies", "taxes"];

export function useCompanyTaxes() {
  return useQuery({ queryKey: TAX_KEY, queryFn: getCompanyTaxes, staleTime: 2 * 60 * 1000 });
}

export function useSetCompanyTaxRate() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (rate: number) => setCompanyTaxRate(rate),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: TAX_KEY }),
  });
}

export function useSetAccountCompany() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, company_id }: { id: number; company_id: string | null }) => setAccountCompany(id, company_id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: TAX_KEY });
      queryClient.invalidateQueries({ queryKey: ["accounts"] });
    },
  });
}
