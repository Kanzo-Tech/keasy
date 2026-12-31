"use client";

import { useState } from "react";
import { Sparkles, TriangleAlert } from "lucide-react";
import {
  Alert,
  AlertTitle,
  Button,
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldRequiredIndicator,
  Input,
  PasswordInput,
  PasswordInputGroup,
  PasswordInputInput,
  PasswordInputTrigger,
  RadioGroup,
  RadioGroupCard,
  RadioGroupIndicator,
  RadioGroupText,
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
import { useRouter } from "@kanzo-tech/navigation/next";
import { MakeScreen } from "@/components/make-screen";
import { $api } from "@/lib/api/client";
import { AI_PROVIDERS, type AiConnection, type AiProvider, providerOf } from "@/lib/ai";
import { coded } from "@/lib/errors";
import { PERSONAL_SETTINGS, WORKSPACE_SETTINGS } from "@/lib/settings";
import { UnsavedChangesGuard } from "@/lib/ui/unsaved-changes-guard";


/**
 * Adding or changing a model, on a screen of its own as New connection is: back, its name and the
 * actions in the header, the form at the full width. What it asks for depends on where the model
 * runs — Anthropic and OpenAI need only their key, a local server its URL, its key optional — and
 * the models are typed as the provider names them: a provider's `GET /models` is not one shape
 * (Anthropic's takes headers its chat completions do not). `personal`: a model of the person's own
 * (`/v1/me/ai/connections`, the same request and view), its key sealed under their own key and used
 * by them alone, before the workspace's; otherwise the workspace's, an Owner's to add.
 */
export function ModelForm({ connection, personal = false }: { connection?: AiConnection; personal?: boolean }) {
  const router = useRouter();
  const BACK = { href: `${personal ? PERSONAL_SETTINGS : WORKSPACE_SETTINGS}/models`, label: "Back to models" };
  const [provider, setProvider] = useState<AiProvider>(connection ? providerOf(connection.base_url) : "anthropic");
  const [name, setName] = useState(connection?.name ?? "");
  const [baseUrl, setBaseUrl] = useState(connection && providerOf(connection.base_url) === "local" ? connection.base_url : "");
  const [apiKey, setApiKey] = useState("");
  const [models, setModels] = useState<string[]>(connection?.models ?? []);
  const shape = AI_PROVIDERS[provider];
  const url = provider === "local" ? baseUrl.trim() : shape.base_url;
  const sentName = name.trim() || shape.label;
  const dirty = !connection && (!!apiKey || models.length > 0 || !!baseUrl);

  const done = { onSuccess: () => router.push(BACK.href) };
  const meta = {
    invalidates: ["/v1/ai/connections", "/v1/me/ai/connections"],
    success: "Model saved",
    failure: "The model was not saved",
  } as const;
  const createShared = $api.useMutation("post", "/v1/ai/connections", { meta });
  const updateShared = $api.useMutation("put", "/v1/ai/connections/{id}", { meta });
  const createMine = $api.useMutation("post", "/v1/me/ai/connections", { meta });
  const updateMine = $api.useMutation("put", "/v1/me/ai/connections/{id}", { meta });
  const create = personal ? createMine : createShared;
  const update = personal ? updateMine : updateShared;
  // A stored key is kept only while the provider it was given for is.
  const keyKept = !!connection?.has_key && providerOf(connection.base_url) === provider;
  const needsKey = provider !== "local" && !keyKept;
  // Left out, a stored key is kept; empty, removed — as a key given for another provider is.
  const body = { name: sentName, base_url: url, models, ...(apiKey.trim() ? { api_key: apiKey } : keyKept || !connection ? {} : { api_key: "" }) };
  const ready = !!url && models.length > 0 && (!needsKey || !!apiKey.trim());
  const save = () =>
    connection ? update.mutate({ params: { path: { id: connection.id } }, body }, done) : create.mutate({ body }, done);
  // The toast names the failure; what to change — a host the deployment does not allow, and who can
  // allow it — is the server's detail, said here beside the fields.
  const error = create.error ?? update.error;
  const failed = error ? coded(error) : undefined;
  const said = failed?.message ?? failed?.detail;

  return (
    <MakeScreen
      actions={
        <Button disabled={!ready} isLoading={create.isPending || update.isPending} size="sm" type="submit">
          {connection ? "Save" : "Add model"}
        </Button>
      }
      back={BACK}
      description={
        personal
          ? "Used by you alone, before the workspace's models. It is sealed with your own key, and every call goes through keasy's server."
          : "Every member can use it. What it asks for depends on where the model runs, and every call goes through keasy's server, which holds the key."
      }
      name={{ value: name, onValueChange: setName, placeholder: shape.label }}
      onSubmit={() => ready && save()}
      title={connection ? `Edit ${connection.name}` : personal ? "Add your own model" : "Add a model"}
    >
          <RadioGroup
            aria-label="Provider"
            columns={3}
            onValueChange={({ value }) => value && setProvider(value as AiProvider)}
            value={provider}
          >
            {(Object.keys(AI_PROVIDERS) as AiProvider[]).map((id) => (
              <RadioGroupCard className="flex-col items-start gap-3 p-4" key={id} value={id}>
                <div className="flex w-full items-start justify-between">
                  <Sparkles aria-hidden className="size-6" />
                  <RadioGroupIndicator />
                </div>
                <div className="flex flex-col gap-0.5">
                  <RadioGroupText className="font-medium">{AI_PROVIDERS[id].label}</RadioGroupText>
                  <span className="text-muted-foreground text-xs">{AI_PROVIDERS[id].detail}</span>
                </div>
              </RadioGroupCard>
            ))}
          </RadioGroup>

          <FieldGroup columns={2}>
            {provider === "local" && (
              <Field required>
                <FieldLabel>
                  Base URL
                  <FieldRequiredIndicator />
                </FieldLabel>
                <Input
                  className="font-mono"
                  onChange={(event) => setBaseUrl(event.target.value)}
                  placeholder="http://host.docker.internal:11434/v1"
                  value={baseUrl}
                />
                <FieldDescription>
                  The root of an OpenAI-compatible API, reached from keasy&apos;s servers, not from your browser: an Ollama on
                  the computer keasy runs on is http://host.docker.internal:11434/v1.
                </FieldDescription>
              </Field>
            )}
            <Field required={needsKey}>
              <FieldLabel>
                API key
                {needsKey && <FieldRequiredIndicator />}
              </FieldLabel>
              <PasswordInput>
                <PasswordInputGroup>
                  <PasswordInputInput
                    autoComplete="new-password"
                    className="font-mono"
                    onChange={(event) => setApiKey(event.target.value)}
                    placeholder={keyKept ? "Stored. Leave empty to keep it" : provider === "local" ? "Optional" : provider === "anthropic" ? "sk-ant-…" : "sk-…"}
                    value={apiKey}
                  />
                  <PasswordInputTrigger />
                </PasswordInputGroup>
              </PasswordInput>
              <FieldDescription>
                {provider === "local" ? "If the server asks for one. " : ""}Sealed on the server and never shown again.
              </FieldDescription>
            </Field>
            <Field className="col-span-full" required>
              <FieldLabel>
                Models
                <FieldRequiredIndicator />
              </FieldLabel>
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
                  <TagsInputInput className="font-mono" placeholder={models.length ? "" : shape.models} />
                </TagsInputControl>
              </TagsInput>
              <FieldDescription>Each name as {provider === "local" ? "the server" : shape.label} writes it, then Enter. Members pick among them.</FieldDescription>
            </Field>
          </FieldGroup>

          {said && (
            <Alert variant="destructive">
              <TriangleAlert />
              <AlertTitle>{said}</AlertTitle>
            </Alert>
          )}
      <UnsavedChangesGuard dirty={dirty && !create.isPending} />
    </MakeScreen>
  );
}
