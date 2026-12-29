"use client";

import { useState } from "react";
import { Cloud, HardDrive, Plus, TriangleAlert } from "lucide-react";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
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
  TagsInput,
  TagsInputContext,
  TagsInputControl,
  TagsInputInput,
  TagsInputItem,
  TagsInputItemDeleteTrigger,
  TagsInputItemInput,
  TagsInputItemPreview,
  TagsInputItemText,
} from "@kanzo-tech/ui";
import { Boundary, Loading } from "@/components/boundary";
import { FormSkeleton, HeaderSkeleton } from "@/components/skeletons";
import { Shared } from "@/components/ai-shared";
import { $api } from "@/lib/api/client";
import { coded } from "@/lib/errors";
import { type AiConnection, useAiSettings } from "@/lib/ai";

/**
 * **Settings › Models** — the workspace's connections: each an OpenAI-compatible endpoint keasy's
 * server calls with its key, and the models of it members may pick. An admin gives the endpoint, its
 * key and the models' names as the provider writes them — typed, not listed from the endpoint: a
 * provider's `GET /models` is not one shape (Anthropic's takes headers its chat completions do not),
 * and Ángel, connecting Claude, would rather write the name. The server says where a question to
 * it goes — *Local* when it resolves the host to its own network, else that host. Zed's picker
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

/** One connection, new or stored: its endpoint, its key, and the models of it to offer, by name. */
function ConnectionForm({ connection, onDone }: { connection?: AiConnection; onDone: () => void }) {
  const [name, setName] = useState(connection?.name ?? "");
  const [baseUrl, setBaseUrl] = useState(connection?.base_url ?? "");
  const [apiKey, setApiKey] = useState("");
  const [removeKey, setRemoveKey] = useState(false);
  const [models, setModels] = useState<string[]>(connection?.models ?? []);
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

  // Left out, the stored key is kept; empty, it is removed.
  const key = apiKey.trim() ? { api_key: apiKey } : removeKey ? { api_key: "" } : {};
  const body = { name, base_url: baseUrl, models, ...key };
  const save = () =>
    connection ? update.mutate({ params: { path: { id: connection.id } }, body }, done) : create.mutate({ body }, done);
  // The toast names the failure; what to change — a host the deployment does not allow, and who can
  // allow it — is the server's detail, said here beside the fields.
  const error = create.error ?? update.error;
  const failed = error ? coded(error) : undefined;
  const said = failed?.message ?? failed?.detail;

  return (
    <>
      <DialogHeader
        title={connection ? `Edit ${connection.name}` : "Add connection"}
      />
      <DialogBody>
        <FieldGroup>
          <Field required>
            <FieldLabel>Base URL</FieldLabel>
            <Input className="font-mono" onChange={(event) => setBaseUrl(event.target.value)} placeholder="https://api.anthropic.com/v1" value={baseUrl} />
            <FieldDescription>
              The root of an OpenAI-compatible API: Anthropic&apos;s is https://api.anthropic.com/v1, OpenAI&apos;s
              https://api.openai.com/v1. An Ollama on the computer keasy runs on is http://host.docker.internal:11434/v1:
              keasy&apos;s server runs in a container, where localhost is the container itself.
            </FieldDescription>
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

          <Field required>
            <FieldLabel>Models</FieldLabel>
            <TagsInput addOnPaste blurBehavior="add" delimiter="," onValueChange={(details) => setModels(details.value)} value={models}>
              <TagsInputControl>
                <TagsInputContext>
                  {(api) =>
                    api.value.map((value, index) => (
                      <TagsInputItem index={index} key={value} value={value}>
                        <TagsInputItemPreview>
                          <TagsInputItemText className="font-mono">{value}</TagsInputItemText>
                          <TagsInputItemDeleteTrigger />
                        </TagsInputItemPreview>
                        <TagsInputItemInput />
                      </TagsInputItem>
                    ))
                  }
                </TagsInputContext>
                <TagsInputInput className="font-mono" placeholder={models.length ? "" : "claude-sonnet-5-6"} />
              </TagsInputControl>
            </TagsInput>
            <FieldDescription>Each name as the provider writes it, then Enter. Members pick among them.</FieldDescription>
          </Field>

          <Field required>
            <FieldLabel>Name</FieldLabel>
            <Input onChange={(event) => setName(event.target.value)} placeholder="Ollama" value={name} />
            <FieldDescription>What members see above its models.</FieldDescription>
          </Field>
        </FieldGroup>
        {said && (
          <Alert variant="destructive">
            <TriangleAlert />
            <AlertTitle>{said}</AlertTitle>
          </Alert>
        )}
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
