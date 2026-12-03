import { describe, expect, it } from "vitest";
import { ASK_IMAGE_MAX_B64, besideImage, fitImageSize, imageUserMessage, normalizeAskImage, parseImageDataUrl } from "../shared/imageInput";
import { askPrompt, askStdin, askSystemPrompt, claudeArgs, normalizeAskRequest, type AskRequest } from "../shared/askClaude";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const img = { mediaType: "image/png" as const, data: PNG };
const req = (over: Partial<AskRequest> = {}): AskRequest => ({ mode: "image", prompt: "", drawing: { id: "tab-1", title: "Whiteboard" }, selection: [], keep: false, model: "sonnet", image: img, ...over });

describe("parseImageDataUrl", () => {
  it("reads the type and base64 of pictures Claude reads", () => {
    expect(parseImageDataUrl(`data:image/png;base64,${PNG}`)).toEqual({ mediaType: "image/png", data: PNG });
    expect(parseImageDataUrl("data:image/jpg;base64,AAAA")?.mediaType).toBe("image/jpeg");
    expect(parseImageDataUrl("data:image/svg+xml;mydraw=truecolor;base64,AAAA")).toBeNull();
    expect(parseImageDataUrl("data:text/plain;base64,AAAA")).toBeNull();
    expect(parseImageDataUrl("https://x/y.png")).toBeNull();
  });
});

describe("normalizeAskImage", () => {
  it("keeps a valid image with its source", () => {
    expect(normalizeAskImage({ ...img, width: 10.4, height: 20, sourceId: "pic", bounds: { x: 1, y: 2, width: 3, height: 4 }, name: "a.png", extra: 1 })).toEqual({
      ...img,
      width: 10,
      height: 20,
      sourceId: "pic",
      bounds: { x: 1, y: 2, width: 3, height: 4 },
      name: "a.png",
    });
  });
  it("refuses other types, junk and pictures that are too big", () => {
    expect(() => normalizeAskImage({ mediaType: "image/svg+xml", data: PNG })).toThrow(/PNG, JPEG/);
    expect(() => normalizeAskImage({ mediaType: "image/png", data: "not base64!" })).toThrow(/invalid/);
    expect(() => normalizeAskImage({ mediaType: "image/png", data: "A".repeat(ASK_IMAGE_MAX_B64 + 4) })).toThrow(/too large/);
    expect(() => normalizeAskImage(null)).toThrow();
  });
  it("drops incomplete bounds", () => {
    expect(normalizeAskImage({ ...img, bounds: { x: 1, y: 2 } }).bounds).toBeUndefined();
  });
});

describe("fitImageSize / besideImage", () => {
  it("scales the longest side down, never up", () => {
    expect(fitImageSize(3136, 1000)).toEqual({ width: 1568, height: 500 });
    expect(fitImageSize(200, 100)).toEqual({ width: 200, height: 100 });
    expect(fitImageSize(100, 4000, 1000)).toEqual({ width: 25, height: 1000 });
  });
  it("places the diagram right of the image", () => {
    expect(besideImage({ x: 10, y: 20, width: 300, height: 200 })).toEqual({ x: 430, y: 20 });
    expect(besideImage(undefined)).toBeNull();
  });
});

describe("Ask with a picture", () => {
  it("sends one stream-json user message with an image block and the text", () => {
    const line = imageUserMessage("hello", img);
    expect(line.endsWith("\n")).toBe(true);
    const m = JSON.parse(line);
    expect(m.type).toBe("user");
    expect(m.message.content[0]).toEqual({ type: "image", source: { type: "base64", media_type: "image/png", data: PNG } });
    expect(m.message.content[1]).toEqual({ type: "text", text: "hello" });
  });
  it("image mode needs a picture; ask can carry one; tidy drops it", () => {
    expect(() => normalizeAskRequest({ ...req(), image: undefined })).toThrow(/picture/);
    expect(normalizeAskRequest(req()).image).toEqual(img);
    expect(normalizeAskRequest(req({ mode: "ask", prompt: "what is this?" })).image).toEqual(img);
    expect(normalizeAskRequest(req({ mode: "tidy" })).image).toBeUndefined();
  });
  it("image mode runs the recipe beside the source element and reads stdin as stream-json", () => {
    const r = req({ image: { ...img, sourceId: "pic1", bounds: { x: 0, y: 0, width: 400, height: 300 } }, prompt: "only the network part" });
    const p = askPrompt(r);
    expect(p).toMatch(/Rebuild the picture attached to this message/);
    expect(p).toMatch(/x 520, y 0/);
    expect(p).toMatch(/only the network part/);
    expect(p).toMatch(/search_stencils/);
    expect(p).toMatch(/build_diagram/);
    expect(claudeArgs(r, "{}")).toContain("--input-format=stream-json");
    expect(claudeArgs(r, "{}").find((a) => a.startsWith("--disallowedTools="))).toMatch(/set_scene/);
    expect(JSON.parse(askStdin(r)).message.content[1].text).toBe(p);
    expect(askSystemPrompt(r)).toMatch(/attached picture/);
  });
  it("a plain ask stays plain text", () => {
    const r = req({ mode: "ask", prompt: "hi", image: undefined });
    expect(askStdin(r)).toBe("hi");
    expect(claudeArgs(r, "{}")).not.toContain("--input-format=stream-json");
    const withPic = req({ mode: "ask", prompt: "hi" });
    expect(askSystemPrompt(withPic)).toMatch(/attached a picture/);
    expect(JSON.parse(askStdin(withPic)).message.content[1].text).toBe("hi");
  });
});
