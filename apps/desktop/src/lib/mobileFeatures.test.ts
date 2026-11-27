import { describe, expect, it } from "vitest";
import {
  classifyPinchScale,
  classifySwipeAxis,
  classifyTouchZone,
  computeSeekDeltaSeconds,
  computeVerticalRatioDelta,
  isNearScreenEdge,
} from "./mobileGestures";
import { findActiveSubtitleText, parseSubtitles } from "./subtitles";

describe("mobile touch gestures", () => {
  it("classifies left, center, and right tap zones accurately", () => {
    expect(classifyTouchZone(60, 390)).toBe("left");
    expect(classifyTouchZone(195, 390)).toBe("center");
    expect(classifyTouchZone(330, 390)).toBe("right");
  });

  it("ignores gestures starting near iOS system edges", () => {
    expect(isNearScreenEdge(10, 200, 390, 844)).toBe(true);
    expect(isNearScreenEdge(380, 200, 390, 844)).toBe(true);
    expect(isNearScreenEdge(200, 12, 390, 844)).toBe(true);
    expect(isNearScreenEdge(200, 400, 390, 844)).toBe(false);
  });

  it("distinguishes horizontal seek from left brightness and right volume drags", () => {
    expect(classifySwipeAxis(5, 5, 100, 400)).toBe("none");
    expect(classifySwipeAxis(32, 6, 100, 400)).toBe("seek");
    expect(classifySwipeAxis(4, -30, 100, 400)).toBe("brightness");
    expect(classifySwipeAxis(4, -30, 300, 400)).toBe("volume");
  });

  it("maps horizontal drag and vertical drag distances smoothly", () => {
    expect(computeSeekDeltaSeconds(390, 390)).toBeCloseTo(90, 2);
    expect(computeSeekDeltaSeconds(-195, 390)).toBeCloseTo(-45, 2);
    expect(computeVerticalRatioDelta(-220, 400)).toBeCloseTo(1.0, 2);
    expect(classifyPinchScale(1.2)).toBe("fill");
    expect(classifyPinchScale(0.8)).toBe("fit");
    expect(classifyPinchScale(1.02)).toBeNull();
  });
});

describe("external SRT & WebVTT subtitle parser", () => {
  it("parses SRT cues, strips formatting tags, and honors timing delay", () => {
    const srt = `1
00:00:01,500 --> 00:00:04,000
<i>Hello</i> world!
Second line

2
00:00:05,000 --> 00:00:07,250
{\\an8}Next cue`;

    const cues = parseSubtitles(srt);
    expect(cues).toHaveLength(2);
    expect(findActiveSubtitleText(cues, 2.0)).toBe("Hello world!\nSecond line");
    expect(findActiveSubtitleText(cues, 4.5)).toBeNull();
    expect(findActiveSubtitleText(cues, 6.0)).toBe("Next cue");
    // +1.0s delay shifts cue later (at t=6.0, effective cue time is 5.0).
    expect(findActiveSubtitleText(cues, 6.0, 1.0)).toBe("Next cue");
  });

  it("parses WebVTT with header, NOTE blocks, and mm:ss.mmm timestamps", () => {
    const vtt = `WEBVTT

NOTE ignore this comment

00:10.000 --> 00:12.500 align:center
<c.yellow>Caption text</c>`;

    const cues = parseSubtitles(vtt);
    expect(cues).toHaveLength(1);
    expect(findActiveSubtitleText(cues, 11.0)).toBe("Caption text");
  });
});
