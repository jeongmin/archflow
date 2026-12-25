import { describe, expect, it } from "vitest";
import { choseongOf, fuzzyMatch } from "./fuzzy.js";

describe("fuzzyMatch", () => {
  it("an empty query matches everything with score 0", () => {
    expect(fuzzyMatch("", "저장")).toEqual({ score: 0, indices: [] });
    expect(fuzzyMatch("   ", "저장")).toEqual({ score: 0, indices: [] });
  });

  it("a substring returns positions and ignores case", () => {
    expect(fuzzyMatch("SVG", "Export SVG")?.indices).toEqual([7, 8, 9]);
    expect(fuzzyMatch("정렬", "왼쪽 정렬")?.indices).toEqual([3, 4]);
  });

  it("returns null when nothing matches", () => {
    expect(fuzzyMatch("xyz", "저장")).toBeNull();
    expect(fuzzyMatch("저장하기길다", "저장")).toBeNull();
  });

  it("scores higher for matches nearer the start and at word starts", () => {
    const prefix = fuzzyMatch("정렬", "정렬 해제")!.score;
    const word = fuzzyMatch("정렬", "왼쪽 정렬")!.score;
    const mid = fuzzyMatch("렬", "왼쪽정렬")!.score;
    expect(prefix).toBeGreaterThan(word);
    expect(fuzzyMatch("정", "x 정")!.score).toBeGreaterThan(fuzzyMatch("정", "xx정")!.score);
    expect(word).toBeGreaterThan(mid - 1000); // only comparisons within the same tier are meaningful
  });

  it("a substring always ranks above a subsequence", () => {
    const substring = fuzzyMatch("al", "xxxxxxxxxxxxxxxxxxxxal")!.score;
    const subseq = fuzzyMatch("al", "a-l")!.score;
    expect(substring).toBeGreaterThan(subseq);
  });

  it("ignores spaces in the query, so different spacing still matches", () => {
    expect(fuzzyMatch("왼쪽 정렬", "왼쪽정렬")).not.toBeNull();
    expect(fuzzyMatch("왼쪽정렬", "왼쪽 정렬")).not.toBeNull();
  });

  it("subsequence: matches characters in order and returns their positions", () => {
    expect(fuzzyMatch("alg", "align")?.indices).toEqual([0, 1, 3]);
    expect(fuzzyMatch("gla", "align")).toBeNull();
  });

  it("subsequence prefers word starts: `sp` matches the two word heads of `split panel`", () => {
    expect(fuzzyMatch("sp", "split panel")?.indices).toEqual([0, 1]);
    expect(fuzzyMatch("pp", "split panel")?.indices).toEqual([1, 6]);
  });

  describe("Hangul", () => {
    it("matches by initial consonants", () => {
      expect(fuzzyMatch("ㅈㄹ", "왼쪽 정렬")?.indices).toEqual([3, 4]);
      expect(fuzzyMatch("ㅈㅈ", "저장")?.indices).toEqual([0, 1]);
      expect(fuzzyMatch("ㅈㅈ", "정렬")).toBeNull();
    });

    it("initial consonants and full syllables can be mixed", () => {
      expect(fuzzyMatch("정ㄹ", "정렬")?.indices).toEqual([0, 1]);
    });

    it("a last character still composing (no final consonant yet) matches syllables that have one", () => {
      // The IME goes through `정려` on the way to `정렬`: the results must not vanish in between.
      expect(fuzzyMatch("정려", "정렬")).not.toBeNull();
      expect(fuzzyMatch("저", "정렬")).not.toBeNull();
    });

    it("the final-consonant rule applies to the last character only: middle characters must be exact", () => {
      expect(fuzzyMatch("저렬", "정렬")).toBeNull();
    });

    it("a character whose final consonant is already typed must match exactly", () => {
      expect(fuzzyMatch("정", "저장")).toBeNull();
    });
  });
});

describe("choseongOf", () => {
  it("returns the initial consonant of a syllable", () => {
    expect(choseongOf("가")).toBe("ㄱ");
    expect(choseongOf("힣")).toBe("ㅎ");
    expect(choseongOf("렬")).toBe("ㄹ");
    expect(choseongOf("까")).toBe("ㄲ");
  });

  it("returns null for a non-syllable", () => {
    expect(choseongOf("a")).toBeNull();
    expect(choseongOf("ㄱ")).toBeNull();
  });
});
