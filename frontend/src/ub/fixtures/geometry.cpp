// Геометрия: шаблоны, пространства имён, классы, лямбды.
#include <algorithm>
#include <iostream>
#include <vector>

namespace geo {
    template <typename T>
    struct Vec2 {
        T x;
        T y;
    };

    class Polygon {
    public:
        explicit Polygon(std::vector<Vec2<double>> pts) : pts_(std::move(pts)) {}

        double area() const {
            double s = 0;
            for (size_t i = 0; i < pts_.size(); ++i) {
                const auto& a = pts_[i];
                const auto& b = pts_[(i + 1) % pts_.size()];
                s += a.x * b.y - b.x * a.y;
            }
            return s / 2;
        }

    private:
        std::vector<Vec2<double>> pts_;
    };
}

int classify(int n) {
    switch (n) {
        case 0:
            return 0;
        case 1:
        case 2:
            return 1;
        default:
            return 2;
    }
}

int main() {
    geo::Polygon p({{0, 0}, {4, 0}, {4, 3}});
    std::vector<int> v{3, 1, 2};
    std::sort(v.begin(), v.end(), [](int a, int b) {
        return a > b;
    });
    while (!v.empty()) {
        v.pop_back();
    }
    do {
        std::cout << p.area() << std::endl;
    } while (false);
    try {
        throw std::runtime_error("x");
    } catch (const std::exception& e) {
        std::cerr << e.what() << std::endl;
    }
    return classify(static_cast<int>(p.area()));
}
