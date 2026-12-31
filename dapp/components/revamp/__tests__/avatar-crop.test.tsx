import "@testing-library/jest-dom";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { avatarFrame, decodeAvatar, exportAvatar } from "@/lib/revamp/avatar-crop";
import { AvatarCrop } from "../avatar-crop";

const originalDecode = global.createImageBitmap;
const decode = jest.fn();
const drawImage = jest.fn();
const encode = jest.fn();
const jpeg = "data:image/jpeg;base64,/9j/2Q==";

function photo(type = "image/jpeg", bytes = [0xff, 0xd8, 0xff], size = 12) {
  const header = new Uint8Array(12);
  header.set(bytes);
  return { size, type, slice: () => ({ arrayBuffer: async () => header.buffer }) } as File;
}

function bitmap(width = 800, height = 400) {
  return { width, height, close: jest.fn() };
}

beforeEach(() => {
  decode.mockReset().mockResolvedValue(bitmap());
  encode.mockReset().mockReturnValue(jpeg);
  drawImage.mockReset();
  global.createImageBitmap = decode;
  jest.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    drawImage, fillRect: jest.fn(), clearRect: jest.fn(),
  } as unknown as CanvasRenderingContext2D);
  jest.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockImplementation(encode);
  jest.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 272 } as DOMRect);
});

afterEach(() => {
  global.createImageBitmap = originalDecode;
  jest.restoreAllMocks();
});

it("keeps the preview and on-demand JPEG aligned while panning and zooming", async () => {
  const ready = jest.fn();
  render(<AvatarCrop source={photo()} onReady={ready} onError={jest.fn()} />);
  const slider = screen.getByRole("slider", { name: "Zoom" });
  const stage = screen.getByRole("group");
  await waitFor(() => expect(slider).toBeEnabled());
  const save = ready.mock.calls.at(-1)![0];
  expect(slider).toHaveValue("125");
  expect(encode).not.toHaveBeenCalled();
  expect(await save()).toMatchObject({preview:jpeg,position:{zoom:125}});
  expect(encode.mock.contexts[0]).toMatchObject({ width: 256, height: 256 });
  expect(drawImage).toHaveBeenLastCalledWith(expect.anything(), -192, -32, 640, 320);

  fireEvent.keyDown(stage, { key: "ArrowRight" });
  fireEvent.keyDown(stage, { key: "ArrowUp", shiftKey: true });
  fireEvent.keyDown(stage, { key: "+" });
  expect(slider).toHaveValue("130");
  const [, left, top, width, height] = drawImage.mock.calls.at(-1)!;
  await save();
  const [, x, y, w, h] = drawImage.mock.calls.at(-1)!;
  expect(x).toBeCloseTo((left - 272) * 256 / 544);
  expect(y).toBeCloseTo((top - 136) * 256 / 544);
  expect(w).toBeCloseTo(width * 256 / 544);
  expect(h).toBeCloseTo(height * 256 / 544);

  stage.setPointerCapture = jest.fn();
  fireEvent(stage, new MouseEvent("pointerdown", { bubbles: true, clientX: 100, clientY: 100 }));
  fireEvent(stage, new MouseEvent("pointermove", { bubbles: true, clientX: 2000, clientY: -2000 }));
  fireEvent.change(slider, { target: { value: "100" } });
  await save();
  expect(drawImage).toHaveBeenLastCalledWith(expect.anything(), 0, 0, 512, 256);
  expect(decode).toHaveBeenCalledTimes(1);
});

it("releases the previous image and invalidates its renderer on replacement and unmount", async () => {
  const first = bitmap(), second = bitmap(400, 800);
  decode.mockResolvedValueOnce(first).mockResolvedValueOnce(second);
  const ready = jest.fn(), error = jest.fn();
  const { rerender, unmount } = render(<AvatarCrop source={photo()} onReady={ready} onError={error} />);
  await waitFor(() => expect(ready).toHaveBeenLastCalledWith(expect.any(Function)));
  const stale = ready.mock.calls.at(-1)![0];
  rerender(<AvatarCrop source={photo()} onReady={ready} onError={error} />);
  expect(first.close).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(ready).toHaveBeenLastCalledWith(expect.any(Function)));
  await expect(stale()).rejects.toThrow("again");
  await ready.mock.calls.at(-1)![0]();
  // The replacement is portrait. Its width fills the 470px design stage,
  // centered on the 272px circle that becomes the exported 256px image.
  const [source, x, y, width, height] = drawImage.mock.calls.at(-1)!;
  expect(source).toBe(second);
  expect(width).toBeCloseTo(470 * 256 / 272);
  expect(height).toBeCloseTo(2 * width);
  expect(x + width / 2).toBeCloseTo(128);
  expect(y + height / 2).toBeCloseTo(128);
  fireEvent.change(screen.getByRole("slider"), { target: { value: "100" } });
  await ready.mock.calls.at(-1)![0]();
  expect(drawImage).toHaveBeenLastCalledWith(second, 0, -128, 256, 512);
  unmount();
  expect(second.close).toHaveBeenCalledTimes(1);
  expect(ready).toHaveBeenLastCalledWith(null);
  expect(error).not.toHaveBeenCalled();
});

it("ignores an earlier photo finishing after a replacement", async () => {
  const old = bitmap(), ready = jest.fn(), error = jest.fn();
  let resolve!: (image: ImageBitmap) => void;
  decode.mockReturnValueOnce(new Promise<ImageBitmap>(accept => { resolve = accept; }));
  const { rerender } = render(<AvatarCrop source={photo()} onReady={ready} onError={error} />);
  await waitFor(() => expect(decode).toHaveBeenCalledTimes(1));
  rerender(<AvatarCrop source={photo()} onReady={ready} onError={error} />);
  await waitFor(() => expect(ready).toHaveBeenLastCalledWith(expect.any(Function)));
  const save = ready.mock.calls.at(-1)![0];
  await act(async () => { resolve(old); });
  expect(old.close).toHaveBeenCalledTimes(1);
  expect(ready).toHaveBeenLastCalledWith(save);
  expect(error).not.toHaveBeenCalled();
});

it("refuses unsupported, disguised, truncated or oversized files before decoding", async () => {
  for (const bad of [photo("image/svg+xml"), photo("image/png", [60, 115, 118, 103]),
    photo("image/jpeg", [], 0), photo("image/jpeg", undefined, 5 * 1024 * 1024 + 1)]) {
    await expect(decodeAvatar(bad)).rejects.toThrow("JPG");
  }
  expect(decode).not.toHaveBeenCalled();
});

it("sends matching PNG and WebP files to the browser decoder with orientation enabled", async () => {
  for (const file of [
    photo("image/png", [137, 80, 78, 71, 13, 10, 26, 10]),
    photo("image/webp", [82, 73, 70, 70, 0, 0, 0, 0, 87, 69, 66, 80]),
  ]) {
    const image = await decodeAvatar(file);
    expect(decode).toHaveBeenLastCalledWith(file, { imageOrientation: "from-image" });
    image.close();
  }
});

it("clears the previous zoom on a damaged replacement", async () => {
  const ready = jest.fn(), error = jest.fn();
  const {rerender} = render(<AvatarCrop source={photo()} onReady={ready} onError={error} />);
  const slider = screen.getByRole("slider");
  await waitFor(() => expect(slider).toBeEnabled());
  fireEvent.change(slider,{target:{value:"190"}});
  decode.mockRejectedValueOnce(new Error("broken"));
  rerender(<AvatarCrop source={photo()} onReady={ready} onError={error} />);
  await waitFor(() => expect(error).toHaveBeenCalled());
  expect(slider).toBeDisabled();
  expect(slider).toHaveValue("125");
  expect(ready).toHaveBeenLastCalledWith(null);
});

it("reports a damaged file without exposing a renderer", async () => {
  decode.mockRejectedValueOnce(new Error("invalid image format"));
  const ready = jest.fn(), error = jest.fn();
  render(<AvatarCrop source={photo()} onReady={ready} onError={error} />);
  await waitFor(() => expect(error).toHaveBeenCalledWith(expect.stringContaining("could not be opened")));
  expect(ready).toHaveBeenLastCalledWith(null);
  expect(encode).not.toHaveBeenCalled();
});

it.each([[8193, 10], [10, 8193], [5000, 5000], [1, 0]])("rejects a decoded %i × %i image", async (w, h) => {
  const image = bitmap(w, h);
  decode.mockResolvedValueOnce(image);
  await expect(decodeAvatar(photo())).rejects.toThrow("8192");
  expect(image.close).toHaveBeenCalledTimes(1);
});

it("removes browser-added ICC segments before the preview is hashed, without touching scan data", () => {
  const jfif = "\xff\xd8\xff\xe0\x00\x10JFIF\0\x01\x01\x00\x00\x01\x00\x01\x00\x00";
  const icc = "\xff\xe2\x01\xd8ICC_PROFILE\0\x01\x01" + "\0".repeat(456);
  const scan = "\xff\xdb\x00\x04\x00\x04\xff\xda\x00\x02\xff\x00\xe2ICC_PROFILE\0\xff\xd9";
  const data = (body: string) => "data:image/jpeg;base64," + btoa(body);
  const frame = avatarFrame(bitmap());
  encode.mockReturnValueOnce(data(jfif + icc + scan));
  expect(exportAvatar(frame)).toBe(data(jfif + scan));
  encode.mockReturnValueOnce(data(jfif + scan));
  expect(exportAvatar(frame)).toBe(data(jfif + scan));
  encode.mockReturnValueOnce(data(jfif + "\xff\xe2\xff\xff" + scan));
  expect(() => exportAvatar(frame)).toThrow("could not be saved");
});

it("re-encodes to meet the 64 KiB limit and rejects an unexpected encoding", () => {
  const frame = avatarFrame(bitmap());
  const large = "data:image/jpeg;base64," + "A".repeat(87384);
  encode.mockReturnValueOnce(large);
  expect(exportAvatar(frame)).toBe(jpeg);
  expect(encode).toHaveBeenCalledTimes(2);
  encode.mockReturnValue(large);
  expect(() => exportAvatar(frame)).toThrow("could not be saved");
  encode.mockReturnValue("data:image/png;base64,ABCD");
  expect(() => exportAvatar(frame)).toThrow("could not be saved");
});
