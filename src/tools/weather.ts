import { z } from "zod";
import { defineTool } from "./core.js";

/** 示例工具：返回模拟天气数据，用于演示工具调用链路 */
export const getWeather = defineTool({
  name: "get_weather",
  description: "获取指定城市的当前天气（示例工具，返回模拟数据）",
  schema: z.object({
    city: z.string().describe("城市名称，例如：杭州"),
  }),
  execute({ city }) {
    return JSON.stringify({ city, condition: "晴", temperature_c: 22, mock: true });
  },
});
