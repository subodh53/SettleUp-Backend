import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard.js';
import { CurrentUser } from '../auth/current-user.decorator.js';
import type { UserProfile } from '../auth/dto.js';
import {
  ExpensesService,
  type CreateExpenseRequest,
  type UpdateExpenseRequest,
} from './expenses.service.js';

@Controller()
@UseGuards(AuthGuard)
export class ExpensesController {
  constructor(private readonly expenses: ExpensesService) {}

  @Post('groups/:id/expenses')
  create(
    @CurrentUser() user: UserProfile,
    @Param('id') id: string,
    @Body() body: CreateExpenseRequest,
  ) {
    return this.expenses.create(user, id, body);
  }

  @Get('groups/:id/expenses')
  list(@CurrentUser() user: UserProfile, @Param('id') id: string) {
    return this.expenses.list(user, id);
  }

  @Patch('expenses/:id')
  update(
    @CurrentUser() user: UserProfile,
    @Param('id') id: string,
    @Body() body: UpdateExpenseRequest,
  ) {
    return this.expenses.update(user, id, body);
  }

  @Delete('expenses/:id')
  @HttpCode(204)
  remove(@CurrentUser() user: UserProfile, @Param('id') id: string) {
    return this.expenses.remove(user, id);
  }
}
