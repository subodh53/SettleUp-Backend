import { Injectable } from '@nestjs/common';
import { CategoriesRepository } from './categories.repository.js';

export interface CategoryView {
  id: string;
  key: string;
  name: string;
}

@Injectable()
export class CategoriesService {
  constructor(private readonly categories: CategoriesRepository) {}

  async list(): Promise<CategoryView[]> {
    const rows = await this.categories.listCategories();
    return rows.map((row) => ({ id: row.id, key: row.key, name: row.name }));
  }
}
