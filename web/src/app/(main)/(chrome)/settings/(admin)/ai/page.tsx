"use client";

import { useState } from "react";
import { Cloud, HardDrive, Plus, TriangleAlert } from "lucide-react";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Checkbox,
  CheckboxGroup,
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
  Input,
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
  NumberInput,
  NumberInputDecrement,
  NumberInputGroup,
  NumberInputIncrement,
  NumberInputInput,
  NumberInputLabel,
  PasswordInput,
  PasswordInputGroup,
  PasswordInputInput,
  PasswordInputTrigger,
  SectionBody,
  SectionDescription,
  SectionFooter,
  SectionHeader,
  SectionRoot,
  SectionTitle,
  SectionTitleGroup,
} from "@kanzo-tech/ui";
import { Boundary, Loading } from "@/components/boundary";
import { FormSkeleton, HeaderSkeleton } from "@/components/skeletons";
import { Shared } from "@/components/ai-shared";
import { $api } from "@/lib/api/client";
import { coded } from "@/lib/errors";
import { type AiConnection, useAiSettings } from "@/lib/ai";

/**
 * **Settings › Models** — the workspace's connections: each an OpenAI-compatible endpoint keasy's
 * server calls with its key, and the models of it members may pick. An admin gives the endpoint and
 * its key, asks it what it serves, and ticks the models to offer; the server says where a question
 * to it goes — *Local* when it resolves the host to its own network, else that host. Zed's picker
 * groups models by provider the same way; Open WebUI has its admin declare each connection local or
 * external, which can be wrong, so here the server finds it.
 */

/** The rows an admin may let each query send: `ai_connections::ROWS` by default, `ROWS_MAX` at most. */
const ROWS_MAX = 1000;

const META = { invalidates: ["/v1/ai/connections"] } as const;

export default function ModelsPage() {
  return (
    <Boundary
      fallback={
        <Loading>
          <SectionRoot>
            <SectionBody scale="page">
              <HeaderSkeleton />
              <FormSkeleton />
            </SectionBody>
          </SectionRoot>
        </Loading>
      }
    >
      <Models />
    </Boundary>
  );
}

/** Where a question to a connection goes, as the server found it. */
function Where({ connection }: { connection: Pick<AiConnection, "local" | "to"> }) {
  return connection.local ? (
    <Badge variant="secondary">
      <HardDrive aria-hidden />
      Local
    </Badge>
  ) : (
    <Badge variant="outline">
      <Cloud aria-hidden />
      Sent to {connection.to}
    </Badge>
  );
}

function Models() {
  const { connections, rows } = useAiSettings();
  // `undefined`: closed; `null`: a new connection.
  const [editing, setEditing] = useState<AiConnection | null | undefined>(undefined);
  return (
    <SectionRoot>
      <SectionBody className="gap-8" scale="page">
        <SectionRoot className="gap-4" fill={false}>
          <SectionHeader>
            <SectionTitleGroup>
              <SectionTitle>Connections</SectionTitle>
              <SectionDescription>
                Any OpenAI-compatible API: Ollama or LM Studio on your network, or a provider. Every call goes through
                keasy&apos;s server, which holds the key.
              </SectionDescription>
            </SectionTitleGroup>
            <Button onClick={() => setEditing(null)} size="sm" variant="outline">
              <Plus aria-hidden />
              Add connection
            </Button>
          </SectionHeader>
          <SectionBody>
            {connections.length === 0 ? (
              <p className="text-muted-foreground text-sm">No model is connected, so Ask and the Assistant are off.</p>
            ) : (
              <ItemGroup className="gap-2">
                {connections.map((connection) => (
                  <Item key={connection.id} variant="outline">
                    <ItemMedia>
                      {connection.local ? <HardDrive aria-hidden className="size-4" /> : <Cloud aria-hidden className="size-4" />}
                    </ItemMedia>
                    <ItemContent>
                      <ItemTitle>
                        {connection.name}
                        <Where connection={connection} />
                      </ItemTitle>
                      <ItemDescription className="font-mono">
                        {connection.base_url} · {connection.models.join(", ")}
                      </ItemDescription>
                    </ItemContent>
                    <ItemActions>
                      <Button aria-label={`Edit ${connection.name}`} onClick={() => setEditing(connection)} size="sm" variant="ghost">
                        Edit
                      </Button>
                    </ItemActions>
                  </Item>
                ))}
              </ItemGroup>
            )}
          </SectionBody>
        </SectionRoot>

        <Rows key={rows} rows={rows} />
      </SectionBody>

      <Dialog lazyMount onOpenChange={(details) => !details.open && setEditing(undefined)} open={editing !== undefined} unmountOnExit>
        <DialogContent>
          {editing !== undefined && <ConnectionForm connection={editing ?? undefined} onDone={() => setEditing(undefined)} />}
        </DialogContent>
      </Dialog>
    </SectionRoot>
  );
}

/** How many rows of each query a model reads, and what every model is sent. */
function Rows({ rows: stored }: { rows: number }) {
  const [rows, setRows] = useState(stored);
  const set = $api.useMutation("put", "/v1/ai/rows", {
    meta: { ...META, success: "Rows per query saved", failure: "Rows per query were not saved" },
  });
  return (
    <SectionRoot className="gap-4" fill={false}>
      <SectionHeader>
        <SectionTitleGroup>
          <SectionTitle>What a model is sent</SectionTitle>
          <SectionDescription>The same for every connection.</SectionDescription>
        </SectionTitleGroup>
      </SectionHeader>
      <SectionBody>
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
            How many rows of each query Ask&apos;s model reads, from 1 to {ROWS_MAX}. The member sees every row in the
            browser; the model reads the first ones and is told how many there were.
          </FieldDescription>
        </Field>
        <Alert variant="warning">
          <TriangleAlert />
          <AlertTitle>What a model is asked leaves the browser</AlertTitle>
          <AlertDescription>
            <Shared rows={rows} />
          </AlertDescription>
        </Alert>
      </SectionBody>
      <SectionFooter className="justify-end">
        <Button disabled={rows === stored} isLoading={set.isPending} onClick={() => set.mutate({ body: { rows } })} size="sm">
          Save
        </Button>
      </SectionFooter>
    </SectionRoot>
  );
}

/**
 * One connection, new or stored: its endpoint and key, asked what it serves, and the models of it to
 * offer. Asking stores nothing; with a stored connection and no key typed, the server tries the
 * stored one.
 */
function ConnectionForm({ connection, onDone }: { connection?: AiConnection; onDone: () => void }) {
  const [name, setName] = useState(connection?.name ?? "");
  const [baseUrl, setBaseUrl] = useState(connection?.base_url ?? "http://localhost:11434/v1");
  const [apiKey, setApiKey] = useState("");
  const [removeKey, setRemoveKey] = useState(false);
  const [offered, setOffered] = useState<string[]>(connection?.models ?? []);
  const [models, setModels] = useState<string[]>(connection?.models ?? []);
  const [where, setWhere] = useState<Pick<AiConnection, "local" | "to"> | undefined>(connection);
  const keyStored = connection?.has_key === true && !removeKey;

  const done = { onSuccess: onDone };
  const create = $api.useMutation("post", "/v1/ai/connections", {
    meta: { ...META, success: "Connection saved", failure: "The connection was not saved" },
  });
  const update = $api.useMutation("put", "/v1/ai/connections/{id}", {
    meta: { ...META, success: "Connection saved", failure: "The connection was not saved" },
  });
  const remove = $api.useMutation("delete", "/v1/ai/connections/{id}", {
    meta: { ...META, success: "Connection removed", failure: "The connection was not removed" },
  });
  // A failure says the endpoint's own words (a wrong key, a refused host), which are its detail.
  const discover = $api.useMutation("post", "/v1/ai/connections/discover");

  // Left out, the stored key is kept (and tried); empty, it is removed (and none is tried).
  const key = apiKey.trim() ? { api_key: apiKey } : removeKey ? { api_key: "" } : {};
  const ask = () =>
    discover.mutate(
      { body: { base_url: baseUrl, id: connection?.id, ...key } },
      {
        onSuccess: (found) => {
          setOffered(found.models);
          setModels((picked) => picked.filter((m) => found.models.includes(m)));
          setWhere(found);
          if (!name.trim()) setName(found.to);
        },
      },
    );
  const body = { name, base_url: baseUrl, models, ...key };
  const save = () =>
    connection ? update.mutate({ params: { path: { id: connection.id } }, body }, done) : create.mutate({ body }, done);
  const failed = discover.error ? coded(discover.error) : undefined;

  return (
    <>
      <DialogHeader
        description="Asking it what it serves stores nothing."
        title={connection ? `Edit ${connection.name}` : "Add connection"}
      />
      <DialogBody>
        <FieldGroup>
          <Field required>
            <FieldLabel>Base URL</FieldLabel>
            <Input className="font-mono" onChange={(event) => setBaseUrl(event.target.value)} placeholder="http://localhost:11434/v1" value={baseUrl} />
            <FieldDescription>The root of the API: Ollama&apos;s is http://localhost:11434/v1, OpenAI&apos;s https://api.openai.com/v1.</FieldDescription>
          </Field>

          <Field>
            <FieldLabel>API key</FieldLabel>
            <PasswordInput>
              <PasswordInputGroup>
                <PasswordInputInput
                  autoComplete="new-password"
                  onChange={(event) => setApiKey(event.target.value)}
                  placeholder={keyStored ? "Stored. Leave empty to keep it" : "None, for a local Ollama"}
                  value={apiKey}
                />
                <PasswordInputTrigger />
              </PasswordInputGroup>
            </PasswordInput>
            <FieldDescription>Stored encrypted on the server, and never sent to a browser.</FieldDescription>
            {keyStored && (
              <Button
                className="self-start"
                onClick={() => {
                  setRemoveKey(true);
                  setApiKey("");
                }}
                size="sm"
                variant="ghost"
              >
                Remove key
              </Button>
            )}
          </Field>

          <div className="flex flex-wrap items-center gap-2">
            <Button disabled={!baseUrl.trim()} isLoading={discover.isPending} onClick={ask} size="sm" variant="outline">
              Find models
            </Button>
            {where && <Where connection={where} />}
            {discover.data && <span className="text-muted-foreground text-xs">Answered in {discover.data.latency_ms} ms</span>}
          </div>
          {failed && (
            <Alert variant="destructive">
              <TriangleAlert />
              <AlertTitle>{failed.message}</AlertTitle>
              {failed.detail && <AlertDescription>{failed.detail}</AlertDescription>}
            </Alert>
          )}

          {offered.length > 0 && (
            <FieldSet>
              <FieldLegend variant="label">Models members may pick</FieldLegend>
              <CheckboxGroup className="max-h-56 gap-1 overflow-auto" onValueChange={setModels} value={models}>
                {offered.map((model) => (
                  <Checkbox className="font-mono" key={model} value={model}>
                    {model}
                  </Checkbox>
                ))}
              </CheckboxGroup>
            </FieldSet>
          )}

          <Field required>
            <FieldLabel>Name</FieldLabel>
            <Input onChange={(event) => setName(event.target.value)} placeholder="Ollama" value={name} />
            <FieldDescription>What members see above its models.</FieldDescription>
          </Field>
        </FieldGroup>
      </DialogBody>
      <DialogFooter>
        {connection && (
          <Button
            className="me-auto"
            isLoading={remove.isPending}
            onClick={() => remove.mutate({ params: { path: { id: connection.id } } }, done)}
            size="sm"
            variant="ghost"
          >
            Remove
          </Button>
        )}
        <Button
          disabled={!name.trim() || !baseUrl.trim() || models.length === 0}
          isLoading={create.isPending || update.isPending}
          onClick={save}
          size="sm"
        >
          Save
        </Button>
      </DialogFooter>
    </>
  );
}
