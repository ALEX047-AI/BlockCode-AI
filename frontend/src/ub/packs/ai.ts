/**
 * Встроенный набор «ИИ и агенты» (Python). Это обычные свои блоки (шаблоны с полями): они вставляются
 * из палитры и сами узнаются в любом Python-файле — в том числе в коде, написанном вручную.
 *
 * Группы:
 * - данные, модели, обучение, оценка — scikit-learn и PyTorch (код запускается в окружении пользователя:
 *   обучение тяжёлых моделей в песочнице BlockCode не выполняется);
 * - языковые модели — вызов через OpenAI-совместимый клиент (его поддерживают многие провайдеры);
 * - схема агента — описание агента для Agent Studio: из блоков `agent.…` собирается схема (см. agentScheme.ts).
 */
import type { CustomBlockDef } from '../custom';

export type AiGroup = 'data' | 'model' | 'train' | 'eval' | 'llm' | 'agent';

export interface PackBlock extends CustomBlockDef {
  group: AiGroup;
}

const py = (id: string, group: AiGroup, name: string, template: string, defaults: Record<string, string>, description?: string): PackBlock => ({
  id: `ai.${id}`, group, name, lang: 'python', template, defaults, description,
});

/** Ключ перевода названия блока набора (bcUb:ai.blocks.*) или null, если блок не из набора. */
export function packNameKey(defId: string): string | null {
  return defId.startsWith('ai.') ? `bcUb:ai.blocks.${defId.slice(3).replace(/\./g, '_')}` : null;
}

export const AI_PACK: PackBlock[] = [
  // Данные
  py('sk.import', 'data', 'Подключить scikit-learn и pandas',
    'import pandas as pd\nfrom sklearn.model_selection import train_test_split\nfrom sklearn.metrics import accuracy_score', {}),
  py('data.csv', 'data', 'Загрузить таблицу', '{{данные}} = pd.read_csv({{файл}})', { данные: 'data', файл: '"data.csv"' }),
  py('data.xy', 'data', 'Признаки и ответ', '{{признаки}} = {{данные}}.drop(columns=[{{столбец}}])\n{{ответ}} = {{данные}}[{{столбец}}]',
    { признаки: 'X', данные: 'data', столбец: '"target"', ответ: 'y' }),
  py('data.split', 'data', 'Разделить на обучение и проверку',
    'X_train, X_test, y_train, y_test = train_test_split({{признаки}}, {{ответ}}, test_size={{доля_проверки}}, random_state=42)',
    { признаки: 'X', ответ: 'y', доля_проверки: '0.2' }),
  // Модели
  py('model.forest', 'model', 'Модель: случайный лес', '{{модель}} = RandomForestClassifier(n_estimators={{деревьев}})', { модель: 'model', деревьев: '100' }),
  py('model.logreg', 'model', 'Модель: логистическая регрессия', '{{модель}} = LogisticRegression(max_iter={{итераций}})', { модель: 'model', итераций: '1000' }),
  py('model.linreg', 'model', 'Модель: линейная регрессия', '{{модель}} = LinearRegression()', { модель: 'model' }),
  py('torch.import', 'model', 'Подключить PyTorch', 'import torch\nfrom torch import nn', {}),
  py('torch.mlp', 'model', 'Нейросеть из слоёв',
    '{{сеть}} = nn.Sequential(\n    nn.Linear({{входов}}, {{нейронов}}),\n    nn.ReLU(),\n    nn.Linear({{нейронов}}, {{выходов}}),\n)',
    { сеть: 'net', входов: '4', нейронов: '32', выходов: '3' }),
  // Обучение
  py('train.fit', 'train', 'Обучить модель', '{{модель}}.fit({{признаки}}, {{ответ}})', { модель: 'model', признаки: 'X_train', ответ: 'y_train' }),
  py('torch.optim', 'train', 'Оптимизатор Adam', '{{оптимизатор}} = torch.optim.Adam({{сеть}}.parameters(), lr={{скорость}})',
    { оптимизатор: 'optimizer', сеть: 'net', скорость: '0.001' }),
  py('torch.loss', 'train', 'Функция потерь', '{{потери}} = nn.{{вид}}()', { потери: 'loss_fn', вид: 'CrossEntropyLoss' }),
  py('torch.loop', 'train', 'Цикл обучения нейросети',
    'for epoch in range({{эпох}}):\n    {{оптимизатор}}.zero_grad()\n    loss = {{потери}}({{сеть}}({{входы}}), {{цели}})\n    loss.backward()\n    {{оптимизатор}}.step()',
    { эпох: '100', оптимизатор: 'optimizer', потери: 'loss_fn', сеть: 'net', входы: 'inputs', цели: 'targets' }),
  py('torch.save', 'train', 'Сохранить нейросеть', 'torch.save({{сеть}}.state_dict(), {{файл}})', { сеть: 'net', файл: '"model.pt"' }),
  // Оценка
  py('eval.predict', 'eval', 'Предсказать', '{{прогноз}} = {{модель}}.predict({{признаки}})', { прогноз: 'pred', модель: 'model', признаки: 'X_test' }),
  py('eval.accuracy', 'eval', 'Точность', 'print("Точность:", accuracy_score({{ответ}}, {{прогноз}}))', { ответ: 'y_test', прогноз: 'pred' }),
  // Языковые модели
  py('llm.client', 'llm', 'Подключить языковую модель', 'from openai import OpenAI\n{{клиент}} = OpenAI(base_url={{адрес}})',
    { клиент: 'client', адрес: '"https://api.example.com/v1"' }),
  py('llm.ask', 'llm', 'Спросить модель',
    '{{ответ}} = {{клиент}}.chat.completions.create(model={{модель}}, messages=[{"role": "user", "content": {{вопрос}}}]).choices[0].message.content',
    { ответ: 'answer', клиент: 'client', модель: '"model-name"', вопрос: '"Привет!"' }),
  // Схема агента (Agent Studio)
  py('agent.new', 'agent', 'Агент', '{{агент}} = Agent({{название}})', { агент: 'agent', название: '"Помощник"' }),
  py('agent.input', 'agent', 'Вход агента', '{{агент}}.input({{имя}})', { агент: 'agent', имя: '"question"' }),
  py('agent.prompt', 'agent', 'Подсказка модели', '{{агент}}.prompt({{шаблон}})', { агент: 'agent', шаблон: '"Ответь кратко: {{input}}"' }),
  py('agent.llm', 'agent', 'Языковая модель', '{{агент}}.llm(system={{роль}})', { агент: 'agent', роль: '"Ты вежливый помощник"' }),
  py('agent.tool', 'agent', 'Инструмент', '{{агент}}.tool({{инструмент}})', { агент: 'agent', инструмент: '"text_stats"' }),
  py('agent.remember', 'agent', 'Запомнить', '{{агент}}.remember({{ключ}})', { агент: 'agent', ключ: '"last_answer"' }),
  py('agent.recall', 'agent', 'Вспомнить', '{{агент}}.recall({{ключ}})', { агент: 'agent', ключ: '"last_answer"' }),
  py('agent.transform', 'agent', 'Преобразовать текст', '{{агент}}.transform({{операция}})', { агент: 'agent', операция: '"trim"' }),
  py('agent.approve', 'agent', 'Подтверждение человеком', '{{агент}}.approve({{вопрос}})', { агент: 'agent', вопрос: '"Отправить ответ?"' }),
  py('agent.output', 'agent', 'Результат агента', '{{агент}}.output({{имя}})', { агент: 'agent', имя: '"answer"' }),
];

export const AI_GROUPS: AiGroup[] = ['data', 'model', 'train', 'eval', 'llm', 'agent'];
