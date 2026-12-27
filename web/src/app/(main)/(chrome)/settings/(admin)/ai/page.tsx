"use client";

import { useState } from "react";
import { Cloud, MonitorSmartphone, TriangleAlert } from "lucide-react";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Item,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  Input,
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
  toast,
} from "@kanzo-tech/ui";
import { Boundary, Loading } from "@/components/boundary";
import { FormSkeleton, HeaderSkeleton } from "@/components/skeletons";
import { $api, type Schemas } from "@/lib/api/client";
import { settled } from "@/lib/api/settled";
import { coded } from "@/lib/errors";

// The models Ask answers on. Search always runs on the model in each member's browser; the Agent
// runs on an external OpenAI-compatible API the server holds the key of, set here. Both are the same
// loop over the same tools, so the one choice an admin makes is whether questions may leave the
// browser, and where to.

type External = Schemas["AiModelView"];

/** What the Agent sends, and through whom: said where the model is set, and again where it is chosen. */
function Sent({ baseUrl }: { baseUrl: string }) {
  let host = "";
  try {
    host = new URL(baseUrl).host;
  } catch {
    host = "this provider";
  }
  return (
    <Alert variant="warning">
      <TriangleAlert />
      <AlertTitle>The Agent&apos;s questions leave the browser</AlertTitle>
      <AlertDescription>
        <p>
          When a member picks Agent, keasy&apos;s server sends <strong>{host}</strong>, with this key:
        </p>
        <ul className="list-disc ps-5">
          <li>the question as they wrote it;</li>
          <li>the graph&apos;s tables and columns, with each column&apos;s commonest values;</li>
          <li>up to 20 rows of each query the Agent runs.</li>
        </ul>
        <p>The graph itself stays in the browser. Search sends nothing.</p>
      </AlertDescription>
    </Alert>
  );
}

const META = { invalidates: ["/v1/ai/model"] } as const;

export default function AiModelPage() {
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
      <AiModel />
    </Boundary>
  );
}

function AiModel() {
  const { external } = settled($api.useSuspenseQuery("get", "/v1/ai/model"));
  // Saved, the form starts again from what the server holds.
  return <Form external={external ?? undefined} key={external?.updated_at ?? "none"} />;
}

function Form({ external }: { external?: External }) {
  const [baseUrl, setBaseUrl] = useState(external?.base_url ?? "https://api.openai.com/v1");
  const [model, setModel] = useState(external?.model ?? "");
  const [apiKey, setApiKey] = useState("");
  const [removeKey, setRemoveKey] = useState(false);

  const set = $api.useMutation("put", "/v1/ai/model", {
    meta: {
      ...META,
      success: "AI model saved",
      failure: "The AI model was not saved",
    },
  });
  const remove = $api.useMutation("delete", "/v1/ai/model", {
    meta: {
      ...META,
      success: "The Agent has no model now",
      failure: "The AI model was not removed",
    },
  });
  // Nothing stored: only its answer, said here. A failure says the provider's own words (a wrong
  // key, an unknown model), which are its detail: the code's title alone would not say which.
  const test = $api.useMutation("post", "/v1/ai/model/test");
  const keyStored = external?.has_key === true && !removeKey;

  // Left out, the stored key is kept (and tried); empty, it is removed (and none is tried).
  const body = () => ({
    base_url: baseUrl,
    model,
    ...(apiKey.trim() ? { api_key: apiKey } : removeKey ? { api_key: "" } : {}),
  });
  const save = () => set.mutate({ body: body() });
  const tryIt = () =>
    test.mutate(
      { body: body() },
      {
        onSuccess: ({ latency_ms }) =>
          toast.create({
            title: "The model answered",
            description: `In ${latency_ms} ms.`,
            type: "success",
          }),
        onError: (error) => {
          const problem = coded(error);
          toast.create({
            title: "The model did not answer",
            description: problem.detail ?? problem.message,
            type: "error",
          });
        },
      },
    );

  return (
    <SectionRoot>
      <SectionBody className="gap-8" scale="page">
        <SectionRoot className="gap-4" fill={false}>
          <SectionHeader>
            <SectionTitleGroup>
              <SectionTitle>Search</SectionTitle>
              <SectionDescription>Short questions, answered in each member&apos;s browser.</SectionDescription>
            </SectionTitleGroup>
          </SectionHeader>
          <SectionBody>
            <Item variant="outline">
              <ItemMedia>
                <MonitorSmartphone aria-hidden className="size-4" />
              </ItemMedia>
              <ItemContent>
                <ItemTitle>Qwen3-4B, in the browser</ItemTitle>
                <ItemDescription>Nothing leaves the member&apos;s device. Needs a GPU.</ItemDescription>
              </ItemContent>
            </Item>
          </SectionBody>
        </SectionRoot>

        <SectionRoot className="gap-4" fill={false}>
          <SectionHeader>
            <SectionTitleGroup>
              <SectionTitle className="flex items-center gap-2">
                <Cloud aria-hidden className="size-4" />
                Agent
              </SectionTitle>
              <SectionDescription>
                Analysis over several queries, on an external model: any OpenAI-compatible API.
              </SectionDescription>
            </SectionTitleGroup>
          </SectionHeader>
          <SectionBody>
            <FieldGroup>
              <Field required>
                <FieldLabel>Base URL</FieldLabel>
                <Input
                  className="font-mono"
                  onChange={(event) => setBaseUrl(event.target.value)}
                  placeholder="https://api.openai.com/v1"
                  value={baseUrl}
                />
                <FieldDescription>The root of the API.</FieldDescription>
              </Field>

              <Field>
                <FieldLabel>API key</FieldLabel>
                <PasswordInput>
                  <PasswordInputGroup>
                    <PasswordInputInput
                      autoComplete="new-password"
                      onChange={(event) => setApiKey(event.target.value)}
                      placeholder={keyStored ? "Stored. Leave empty to keep it" : "sk-…"}
                      value={apiKey}
                    />
                    <PasswordInputTrigger />
                  </PasswordInputGroup>
                </PasswordInput>
                <FieldDescription>
                  Stored encrypted on the server. The Agent uses it for every member. An API that takes no
                  key, such as a local Ollama, leaves it empty.
                </FieldDescription>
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
                <FieldLabel>Model</FieldLabel>
                <Input
                  className="font-mono"
                  onChange={(event) => setModel(event.target.value)}
                  placeholder="gpt-4.1-mini"
                  value={model}
                />
                <FieldDescription>The name the provider gives it.</FieldDescription>
              </Field>
            </FieldGroup>

            <Sent baseUrl={baseUrl} />
          </SectionBody>
        </SectionRoot>
      </SectionBody>

      <SectionFooter className="justify-end gap-2">
        {external && (
          <Button isLoading={remove.isPending} onClick={() => remove.mutate({})} size="sm" variant="ghost">
            Remove the Agent&apos;s model
          </Button>
        )}
        <Button
          disabled={!baseUrl.trim() || !model.trim()}
          isLoading={test.isPending}
          onClick={tryIt}
          size="sm"
          variant="outline"
        >
          Test connection
        </Button>
        <Button disabled={!baseUrl.trim() || !model.trim()} isLoading={set.isPending} onClick={save} size="sm">
          Save
        </Button>
      </SectionFooter>
    </SectionRoot>
  );
}
