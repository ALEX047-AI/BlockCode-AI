// Склад: пространства имён, свойства, LINQ, switch, using.
using System;
using System.Collections.Generic;
using System.Linq;

namespace Demo.Store
{
    public enum Unit
    {
        Piece,
        Kilogram
    }

    public class Product
    {
        public string Name { get; set; } = "";
        public decimal Price { get; init; }

        public override string ToString() => $"{Name}: {Price}";
    }

    public static class Inventory
    {
        private static readonly List<Product> Items = new();

        public static decimal Total()
        {
            return Items.Where(p => p.Price > 0).Sum(p => p.Price);
        }

        public static string Label(Unit unit)
        {
            switch (unit)
            {
                case Unit.Piece:
                    return "шт";
                default:
                    return "кг";
            }
        }

        public static void Main()
        {
            Items.Add(new Product { Name = "Яблоко", Price = 10m });
            foreach (var p in Items)
            {
                if (p.Price > 5)
                {
                    Console.WriteLine(p);
                }
                else
                {
                    Console.WriteLine("дёшево");
                }
            }
            try
            {
                Console.WriteLine(Total());
            }
            catch (InvalidOperationException e)
            {
                Console.WriteLine(e.Message);
            }
        }
    }
}
