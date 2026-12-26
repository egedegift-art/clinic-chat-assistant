// Asks Claude for the next reply.

import Anthropic from "@anthropic-ai/sdk";
import { REPLY_SCHEMA, buildInstructions } from "./prompt.js";

/** The model gave no answer we can use. `reason` is safe to show to staff. */
export class NoAnswerError extends Error {
  constructor(reason) {
    super(reason);
    this.name = "NoAnswerError";
  }
}

export function createBrain({ config, client = new Anthropic({ timeout: 45_000 }) }) {
  const instructions = buildInstructions(config);

  async function ask({ situation, messages }) {
    const response = await client.messages.create({
      model: config.ai.model,
      // Room for the model's thinking as well as the short reply.
      max_tokens: 8000,
      system: [
        { type: "text", text: instructions, cache_control: { type: "ephemeral" } },
        { type: "text", text: situation },
      ],
      messages,
      output_config: {
        effort: config.ai.effort,
        format: { type: "json_schema", schema: REPLY_SCHEMA },
      },
    });
    if (response.stop_reason !== "end_turn") return null;
    const text = response.content.findLast((block) => block.type === "text")?.text;
    try {
      const answer = JSON.parse(text);
      return REPLY_SCHEMA.required.every((key) => key in answer) ? answer : null;
    } catch {
      return null;
    }
  }

  return {
    /** Returns the answer, trying once more if the first one is unusable. */
    async think(request) {
      try {
        const answer = (await ask(request)) ?? (await ask(request));
        if (answer) return answer;
      } catch (error) {
        if (error instanceof Anthropic.AuthenticationError) {
          throw new NoAnswerError("Claude rejected the API key. Check ANTHROPIC_API_KEY.");
        }
        if (error instanceof Anthropic.PermissionDeniedError || error instanceof Anthropic.NotFoundError) {
          throw new NoAnswerError(`Claude wouldn't use the model "${config.ai.model}". Check "ai: model" in clinic.yaml.`);
        }
        if (error instanceof Anthropic.RateLimitError) {
          throw new NoAnswerError("Claude is over its usage limit. Check your plan limits at platform.claude.com.");
        }
        if (error instanceof Anthropic.APIConnectionError) {
          throw new NoAnswerError("Claude couldn't be reached.");
        }
        if (error instanceof Anthropic.APIError) {
          throw new NoAnswerError(`Claude returned an error (${error.status}): ${error.message}`);
        }
        throw error;
      }
      throw new NoAnswerError("Claude gave no usable answer.");
    },
  };
}
