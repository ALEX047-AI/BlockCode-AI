class EventBus:
    def __init__(self):
        self.handlers = {}

    def subscribe(self, event, handler):
        self.handlers.setdefault(event, []).append(handler)

    def publish(self, event, payload):
        results = []
        for h in self.handlers.get(event, []):
            results.append(h(payload))
        return results


class Logger:
    def __init__(self):
        self.lines = []

    def __call__(self, payload):
        self.lines.append("лог: " + str(payload))
        return len(self.lines)


def double(x):
    return x * 2


bus = EventBus()
log = Logger()
bus.subscribe("число", double)
bus.subscribe("число", log)
bus.subscribe("текст", log)
print(bus.publish("число", 21))
print(bus.publish("текст", "привет"))
print(bus.publish("нет", 0))
print(log.lines)
