import type { ComponentTone, IncidentStatus, Severity } from '../types';

export function getStatusTone(status: IncidentStatus): ComponentTone {
  switch (status) {
    case 'resolved':
      return 'success';
    case 'in_progress':
      return 'cyan';
    case 'open':
      return 'warning';
  }
}

export function getSeverityTone(severity: Severity): ComponentTone {
  switch (severity) {
    case 'critical':
      return 'danger';
    case 'high':
      return 'warning';
    case 'medium':
      return 'cyan';
    case 'low':
      return 'neutral';
  }
}
