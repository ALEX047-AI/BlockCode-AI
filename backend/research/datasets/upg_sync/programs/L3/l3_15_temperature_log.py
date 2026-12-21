class Sensor:
    def __init__(self, name, values):
        self.name = name
        self.values = values

    def stats(self):
        lo = min(self.values)
        hi = max(self.values)
        avg = sum(self.values) / len(self.values)
        return lo, hi, round(avg, 1)


class Station:
    def __init__(self):
        self.sensors = []

    def add(self, sensor):
        self.sensors.append(sensor)
        return self

    def report(self):
        for s in self.sensors:
            lo, hi, avg = s.stats()
            flag = "!" if hi - lo > 10 else ""
            print(f"{s.name}: {lo}..{hi}, среднее {avg} {flag}")


station = Station()
station.add(Sensor("север", [-5, -2, 0, 3])).add(Sensor("юг", [12, 25, 18, 9]))
station.report()
