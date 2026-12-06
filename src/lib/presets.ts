export interface TemplatePreset {
  id: string;
  label: string;
  template: string;
}

export const QWEN_TEMPLATE = `{%- if tools %}
    {{- '<|im_start|>system\\n' }}
    {%- if messages[0]['role'] == 'system' %}
        {{- messages[0]['content'] }}
    {%- else %}
        {{- 'You are Qwen, created by Alibaba Cloud. You are a helpful assistant.' }}
    {%- endif %}
    {{- "\\n\\n# Tools\\n\\nYou may call one or more functions to assist with the user query.\\n\\nYou are provided with function signatures within <tools></tools> XML tags:\\n<tools>" }}
    {%- for tool in tools %}
        {{- "\\n" }}
        {{- tool | tojson }}
    {%- endfor %}
    {{- "\\n</tools>\\n\\nFor each function call, return a json object with function name and arguments within <tool_call></tool_call> XML tags:\\n<tool_call>\\n{{\\"name\\": <function-name>, \\"arguments\\": <args-json-object>}}\\n</tool_call><|im_end|>\\n" }}
{%- else %}
    {%- if messages[0]['role'] == 'system' %}
        {{- '<|im_start|>system\\n' + messages[0]['content'] + '<|im_end|>\\n' }}
    {%- else %}
        {{- '<|im_start|>system\\nYou are Qwen, created by Alibaba Cloud. You are a helpful assistant.<|im_end|>\\n' }}
    {%- endif %}
{%- endif %}
{%- for message in messages %}
    {%- if (message.role == "user") or (message.role == "system" and not loop.first) or (message.role == "assistant" and not message.tool_calls) %}
        {{- '<|im_start|>' + message.role + '\\n' + message.content + '<|im_end|>' + '\\n' }}
    {%- elif message.role == "assistant" %}
        {{- '<|im_start|>' + message.role }}
        {%- if message.content %}
            {{- '\\n' + message.content }}
        {%- endif %}
        {%- for tool_call in message.tool_calls %}
            {%- if tool_call.function is defined %}
                {%- set tool_call = tool_call.function %}
            {%- endif %}
            {{- '\\n<tool_call>\\n{"name": "' }}
            {{- tool_call.name }}
            {{- '", "arguments": ' }}
            {{- tool_call.arguments | tojson }}
            {{- '}\\n</tool_call>' }}
        {%- endfor %}
        {{- '<|im_end|>\\n' }}
    {%- elif message.role == "tool" %}
        {%- if (loop.index0 == 0) or (messages[loop.index0 - 1].role != "tool") %}
            {{- '<|im_start|>user' }}
        {%- endif %}
        {{- '\\n<tool_response>\\n' }}
        {{- message.content }}
        {{- '\\n</tool_response>' }}
        {%- if loop.last or (messages[loop.index0 + 1].role != "tool") %}
            {{- '<|im_end|>\\n' }}
        {%- endif %}
    {%- endif %}
{%- endfor %}
{%- if add_generation_prompt %}
    {{- '<|im_start|>assistant\\n' }}
{%- endif %}`;

export const CHATML_TEMPLATE = `{%- for message in messages %}
    {{- '<|im_start|>' + message.role + '\\n' + message.content + '<|im_end|>\\n' }}
{%- endfor %}
{%- if add_generation_prompt %}
    {{- '<|im_start|>assistant\\n' }}
{%- endif %}`;

export const LLAMA3_TEMPLATE = `{{- bos_token }}
{%- if messages[0]['role'] == 'system' %}
    {%- set system_message = messages[0]['content'] | trim %}
    {%- set loop_messages = messages[1:] %}
{%- else %}
    {%- set system_message = "" %}
    {%- set loop_messages = messages %}
{%- endif %}
{{- "<|start_header_id|>system<|end_header_id|>\\n\\n" }}
{%- if tools %}
    {{- "Environment: ipython\\n\\n" }}
{%- endif %}
{{- system_message }}
{{- "<|eot_id|>" }}
{%- for message in loop_messages %}
    {{- "<|start_header_id|>" + message['role'] + "<|end_header_id|>\\n\\n" + (message['content'] | trim) + "<|eot_id|>" }}
{%- endfor %}
{%- if add_generation_prompt %}
    {{- "<|start_header_id|>assistant<|end_header_id|>\\n\\n" }}
{%- endif %}`;

export const GEMMA_TEMPLATE = `{{- bos_token }}
{%- if messages[0]['role'] == 'system' %}
    {{- raise_exception('System role not supported directly') }}
{%- endif %}
{%- for message in messages %}
    {%- set role = 'model' if message['role'] == 'assistant' else message['role'] %}
    {{- '<start_of_turn>' + role + '\\n' + (message['content'] | trim) + '<end_of_turn>\\n' }}
{%- endfor %}
{%- if add_generation_prompt %}
    {{- '<start_of_turn>model\\n' }}
{%- endif %}`;

export const TEMPLATE_PRESETS: TemplatePreset[] = [
  {
    id: 'qwen-tools',
    label: 'Qwen 2.5 (Tools)',
    template: QWEN_TEMPLATE,
  },
  {
    id: 'chatml',
    label: 'ChatML (基本形)',
    template: CHATML_TEMPLATE,
  },
  {
    id: 'llama3',
    label: 'Llama 3',
    template: LLAMA3_TEMPLATE,
  },
  {
    id: 'gemma',
    label: 'Gemma 2',
    template: GEMMA_TEMPLATE,
  },
];

export const SAMPLE_ARG_SCENARIOS = {
  toolCall: {
    label: 'ツール呼び出しあり',
    args: {
      messages: [
        { role: 'system', content: 'あなたは親切で正確なAIアシスタントです。' },
        { role: 'user', content: '東京の今日の天気を教えてください。' },
        {
          role: 'assistant',
          content: '',
          tool_calls: [
            {
              type: 'function',
              function: {
                name: 'get_weather',
                arguments: { location: 'Tokyo', unit: 'celsius' },
              },
            },
          ],
        },
        {
          role: 'tool',
          content: '{"location": "Tokyo", "temp": 22, "condition": "晴れ"}',
        },
      ],
      tools: [
        {
          type: 'function',
          function: {
            name: 'get_weather',
            description: '指定された都市の現在の天気を取得する',
            parameters: {
              type: 'object',
              properties: {
                location: { type: 'string', description: '都市名' },
                unit: { type: 'string', enum: ['celsius', 'fahrenheit'] },
              },
              required: ['location'],
            },
          },
        },
      ],
      add_generation_prompt: true,
    },
  },
  basicChat: {
    label: '通常チャット',
    args: {
      messages: [
        { role: 'system', content: '簡潔かつ丁寧に回答してください。' },
        { role: 'user', content: 'TypeScript の型推論の利点を3つ教えて。' },
        { role: 'assistant', content: '1. バグの早期発見\n2. 補完の強化\n3. リファクタリングの安全性向上' },
        { role: 'user', content: 'ありがとう！' },
      ],
      tools: [],
      add_generation_prompt: true,
    },
  },
  noSystem: {
    label: 'System 省略',
    args: {
      messages: [{ role: 'user', content: 'こんにちは！' }],
      tools: [],
      add_generation_prompt: true,
    },
  },
};
