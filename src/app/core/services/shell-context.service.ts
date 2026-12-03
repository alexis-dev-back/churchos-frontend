import { Injectable } from '@angular/core';
import { BehaviorSubject } from 'rxjs';

@Injectable({ providedIn: 'root' })
export class ShellContextService {
  private readonly detailLabelSubject = new BehaviorSubject<string>('');
  readonly detailLabel$ = this.detailLabelSubject.asObservable();

  setDetailLabel(label: string): void {
    this.detailLabelSubject.next(label.trim());
  }

  clearDetailLabel(): void {
    this.detailLabelSubject.next('');
  }
}
