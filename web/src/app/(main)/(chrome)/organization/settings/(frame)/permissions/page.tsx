"use client";

import { useState } from "react";
import { TriangleAlert } from "lucide-react";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Field,
  FieldDescription,
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
  NativeSelect,
  NativeSelectOption,
  NumberInput,
  NumberInputDecrement,
  NumberInputGroup,
  NumberInputIncrement,
  NumberInputInput,
  NumberInputLabel,
  SectionBody,
  SectionFooter,
  SectionRoot,
  Switch,
} from "@kanzo-tech/ui";
import { Shared } from "@/components/ai-shared";
import { Boundary, Loading } from "@/components/boundary";
import { Pending, SettingsBlock, SettingsTitle } from "@/components/settings-frame";
import { FormSkeleton } from "@/components/skeletons";
import { $api } from "@/lib/api/client";
import { useAiSettings } from "@/lib/ai";
import { WORKSPACE, type WorkspaceSettings } from "@/lib/pending";

/** The rows an Owner may let each query send: `ai_connections::ROWS` by default, `ROWS_MAX` at most. */
const ROWS_MAX = 1000;

/**
 * **Settings › Permissions** — what members can do without anyone sharing, GitHub's *Member
 * privileges*: whether they create graphs, what they hold on a graph nobody shared with them
 * (Reader, decided on 31 Dec), whether a Writer may share a graph read-only with someone outside
 * (#227), and whether a member's own AI key is used (D6). A graph's own Access page shares further.
 * What a model is sent sits here too: it is the workspace's rule for every model, not one model's.
 */
export default function PermissionsPage() {
  const [settings, setSettings] = useState<WorkspaceSettings>(WORKSPACE.settings);
  const set = <K extends keyof WorkspaceSettings>(key: K, value: WorkspaceSettings[K]) => setSettings((s) => ({ ...s, [key]: value }));
  const workspace = WORKSPACE.name;

  return (
    <SectionRoot>
      <SettingsTitle
        actions={<Pending issue="#225" />}
        description="What members can do without anyone sharing. A graph's own Access page shares it further."
        title="Permissions"
      />
      <SectionBody className="gap-8 overflow-auto" scale="page">
        <SettingsBlock description="Graphs, people outside the workspace, and AI keys." title="Members">
          <ItemGroup className="gap-2">
            <Item variant="outline">
              <ItemContent>
                <ItemTitle>Members can create graphs</ItemTitle>
                <ItemDescription>Whoever creates a graph is its Writer. Owners are Writers of every graph.</ItemDescription>
              </ItemContent>
              <ItemActions>
                <Switch
                  aria-label="Members can create graphs"
                  checked={settings.members_create_graphs}
                  onCheckedChange={(d) => set("members_create_graphs", d.checked)}
                />
              </ItemActions>
            </Item>
            <Item variant="outline">
              <ItemContent>
                <ItemTitle>Members&apos; access to every graph</ItemTitle>
                <ItemDescription>What a member has on a graph nobody shared with them. A grant only raises it.</ItemDescription>
              </ItemContent>
              <ItemActions>
                <NativeSelect
                  aria-label="Members' access to every graph"
                  onChange={(e) => set("default_graph_access", e.target.value as WorkspaceSettings["default_graph_access"])}
                  size="sm"
                  value={settings.default_graph_access}
                >
                  <NativeSelectOption value="none">No access</NativeSelectOption>
                  <NativeSelectOption value="reader">Reader</NativeSelectOption>
                  <NativeSelectOption value="writer">Writer</NativeSelectOption>
                </NativeSelect>
              </ItemActions>
            </Item>
            <Item variant="outline">
              <ItemContent>
                <ItemTitle>Writers can share with people outside {workspace}</ItemTitle>
                <ItemDescription>Read-only, one graph at a time. They inherit nothing from the workspace.</ItemDescription>
              </ItemContent>
              <ItemActions>
                <Switch
                  aria-label={`Writers can share with people outside ${workspace}`}
                  checked={settings.outside_collaborators}
                  onCheckedChange={(d) => set("outside_collaborators", d.checked)}
                />
              </ItemActions>
            </Item>
            <Item variant="outline">
              <ItemContent>
                <ItemTitle>Members can use their own AI keys</ItemTitle>
                <ItemDescription>
                  A member&apos;s key is used only by them, before {workspace}&apos;s models. Off, they use {workspace}&apos;s models alone.
                </ItemDescription>
              </ItemContent>
              <ItemActions>
                <Switch
                  aria-label="Members can use their own AI keys"
                  checked={settings.personal_ai}
                  onCheckedChange={(d) => set("personal_ai", d.checked)}
                />
              </ItemActions>
            </Item>
          </ItemGroup>
        </SettingsBlock>

        <Boundary
          fallback={
            <Loading>
              <FormSkeleton />
            </Loading>
          }
        >
          <ModelRows />
        </Boundary>
      </SectionBody>
    </SectionRoot>
  );
}

/** How many rows of each query a model reads, and what every model is sent. */
function ModelRows() {
  const { rows: stored } = useAiSettings();
  return <Rows key={stored} stored={stored} />;
}

function Rows({ stored }: { stored: number }) {
  const [rows, setRows] = useState(stored);
  const set = $api.useMutation("put", "/v1/ai/rows", {
    meta: { invalidates: ["/v1/ai/connections"], success: "Rows per query saved", failure: "Rows per query were not saved" },
  });
  return (
    <SettingsBlock description="The same for every model, the workspace's and a member's own." title="What a model is sent">
      <div className="flex flex-col gap-4">
        <Field>
          <NumberInput
            max={ROWS_MAX}
            min={1}
            onValueChange={(details) => Number.isFinite(details.valueAsNumber) && setRows(details.valueAsNumber)}
            value={String(rows)}
          >
            <NumberInputLabel>Rows per query</NumberInputLabel>
            <NumberInputGroup className="max-w-40">
              <NumberInputInput />
              <NumberInputIncrement />
              <NumberInputDecrement />
            </NumberInputGroup>
          </NumberInput>
          <FieldDescription>
            How many rows of each query Ask&apos;s model reads, from 1 to {ROWS_MAX}. The member sees every row in the browser;
            the model reads the first ones and is told how many there were.
          </FieldDescription>
        </Field>
        <Alert variant="warning">
          <TriangleAlert />
          <AlertTitle>What a model is asked leaves the browser</AlertTitle>
          <AlertDescription>
            <Shared rows={rows} />
          </AlertDescription>
        </Alert>
        <SectionFooter className="justify-end px-0">
          <Button disabled={rows === stored} isLoading={set.isPending} onClick={() => set.mutate({ body: { rows } })} size="sm">
            Save
          </Button>
        </SectionFooter>
      </div>
    </SettingsBlock>
  );
}
