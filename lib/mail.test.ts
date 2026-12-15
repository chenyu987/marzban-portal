import { describe, expect, it } from "vitest";
import { mailPayload, parseCc } from "./mail";

describe("mailPayload", () => {
  it("发给客人：带回复地址，客人点回复到客服邮箱", () => {
    expect(mailPayload("no-reply@x.test", "a@x.test", "s", "t", "support@x.test")).toEqual({
      from: "no-reply@x.test",
      to: ["a@x.test"],
      subject: "s",
      text: "t",
      reply_to: "support@x.test",
    });
  });

  it("发给客服邮箱自己（管理员提醒）：不加回复地址", () => {
    expect(mailPayload("no-reply@x.test", "support@x.test", "s", "t", "support@x.test")).not.toHaveProperty("reply_to");
  });

  it("没配客服邮箱：不加", () => {
    expect(mailPayload("no-reply@x.test", "a@x.test", "s", "t", null)).not.toHaveProperty("reply_to");
  });

  it("管理员提醒带抄送：有 cc，没有回复地址", () => {
    const p = mailPayload("no-reply@x.test", "support@x.test", "s", "t", "support@x.test", ["me@x.test"]);
    expect(p).toMatchObject({ to: ["support@x.test"], cc: ["me@x.test"] });
    expect(p).not.toHaveProperty("reply_to");
  });

  it("没有抄送：不带 cc 字段", () => {
    expect(mailPayload("no-reply@x.test", "a@x.test", "s", "t", null, [])).not.toHaveProperty("cc");
  });
});

describe("parseCc", () => {
  it("没配：空", () => {
    expect(parseCc(undefined, "support@x.test")).toEqual([]);
    expect(parseCc("  ", "support@x.test")).toEqual([]);
  });

  it("逗号、中文逗号、空格分隔都认", () => {
    expect(parseCc("a@x.test, b@y.test，c@z.test d@w.test", "support@x.test")).toEqual(["a@x.test", "b@y.test", "c@z.test", "d@w.test"]);
  });

  it("去掉不像邮箱的、重复的（不分大小写）和收件人自己", () => {
    expect(parseCc("a@x.test,A@X.test,not-mail,support@x.test,Support@X.test,b@", "support@x.test")).toEqual(["a@x.test"]);
  });
});
