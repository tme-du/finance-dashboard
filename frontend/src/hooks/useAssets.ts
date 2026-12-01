import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  getAssets,
  createAsset,
  updateAsset,
  deleteAsset,
  addAssetValuation,
  deleteAssetValuation,
  type AssetInput,
} from "../services/api";

export function useAssets() {
  return useQuery({ queryKey: ["assets"], queryFn: getAssets });
}

/** Asset changes move net worth, so refresh both. */
function useAssetMutation<V>(fn: (v: V) => Promise<unknown>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["assets"] });
      queryClient.invalidateQueries({ queryKey: ["networth"] });
    },
  });
}

export const useCreateAsset = () => useAssetMutation((data: AssetInput) => createAsset(data));

export const useUpdateAsset = () =>
  useAssetMutation(({ id, data }: { id: number; data: Partial<AssetInput> }) => updateAsset(id, data));

export const useDeleteAsset = () => useAssetMutation((id: number) => deleteAsset(id));

export const useAddValuation = () =>
  useAssetMutation(
    ({ id, data }: { id: number; data: { date: string; value: number; source: "appraisal" | "estimate"; note?: string | null } }) =>
      addAssetValuation(id, data),
  );

export const useDeleteValuation = () =>
  useAssetMutation(({ id, valuationId }: { id: number; valuationId: number }) => deleteAssetValuation(id, valuationId));
